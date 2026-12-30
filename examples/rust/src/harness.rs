//! Chaos DST, Reconciler, and AdversarialPack (4/4) harness for ticket-box (Rust).

use std::collections::BTreeMap;

use crux_rs::adversarial::adversarial_principals;
use crux_rs::dst_engine::{canonical_debug_fingerprint, FaultMode, SimulatableSystem};
use crux_rs::runtime::CruxApp;
use crux_rs::types::{
    ConsentFlags, Effect, ExecutionContext, LawDefinition, ObligationStatus, PendingObligation,
    Principal, Role, RuntimeEnv,
};

use crate::app::build_app_variant;
use crate::clouds::notifications::fake::{purge_notification_subject, record_notification};
use crate::clouds::payments::contract::ChargeStatus;
use crate::clouds::payments::fake::apply_payments_command;
use crate::domain::box_office::TicketWorld;
use crate::laws::ticket_laws::TICKET_LAWS;
use crate::platform::secrets::load_scoped_secrets;
use crate::syncs::ticket_syncs::TicketVariant;

const BUYERS: &[(&str, &str, &str)] = &[
    ("t1", "buyer_1", "alice@example.com"),
    ("t2", "buyer_2", "bob@example.com"),
    ("t3", "buyer_3", "carol@example.com"),
];

#[derive(Debug, Clone)]
pub struct TicketActionItem {
    pub label: String,
    pub principal: Principal,
    pub action: &'static str,
    pub target_org_id: &'static str,
    pub payload: BTreeMap<String, String>,
    pub consent_analytics: bool,
    pub pre_charge_update: Option<(String, ChargeStatus)>,
}

pub fn init_world() -> TicketWorld {
    let secrets = load_scoped_secrets(RuntimeEnv::Dst);
    let mut sensitive = vec![secrets.webhook_secret];
    for (_, _, email) in BUYERS {
        sensitive.push((*email).to_string());
    }
    TicketWorld {
        known_sensitive_values: sensitive,
        ..TicketWorld::default()
    }
}

fn execute_critical_on_partner(world: &mut TicketWorld, ob: &PendingObligation) {
    if ob.cloud == "payments" {
        apply_payments_command(
            &mut world.payments,
            &ob.command,
            &ob.idempotency_key,
            &ob.payload,
        );
    } else if ob.cloud == "notifications" && ob.command == "purgeSubject" {
        let buyer_id = ob.payload.get("buyerId").map(String::as_str).unwrap_or("");
        purge_notification_subject(&mut world.notifications, buyer_id);
    }
}

pub fn execute_ticket_effects(
    effects: Vec<Effect>,
    world: &mut TicketWorld,
    fault_mode: FaultMode,
) -> Option<String> {
    let mut fault_label = None;
    for eff in effects {
        match eff {
            Effect::Sink { event, payload, .. } => {
                let ticket_id = payload.get("ticketId").cloned().unwrap_or_default();
                let buyer_id = world
                    .tickets
                    .get(&ticket_id)
                    .map(|t| t.buyer_id.clone())
                    .unwrap_or_default();
                let org_id = payload
                    .get("orgId")
                    .cloned()
                    .unwrap_or_else(|| world.event.org_id.clone());
                record_notification(
                    &mut world.notifications,
                    &event,
                    &ticket_id,
                    &buyer_id,
                    &org_id,
                    &payload,
                );
            }
            Effect::Critical {
                obligation_id,
                idempotency_key,
                cloud,
                command,
                payload,
                version,
            } => {
                let mut ob = PendingObligation {
                    id: obligation_id,
                    cloud,
                    command,
                    payload,
                    idempotency_key,
                    version,
                    created_at_step: world.step_counter,
                    status: ObligationStatus::Pending,
                    attempts: 1,
                };
                match fault_mode {
                    FaultMode::AmbiguousTimeoutSucceeded => {
                        execute_critical_on_partner(world, &ob);
                        fault_label = Some("ambiguous_timeout(partner_committed)".to_string());
                    }
                    FaultMode::AmbiguousTimeoutFailed => {
                        fault_label = Some("ambiguous_timeout(partner_dropped)".to_string());
                    }
                    FaultMode::Normal | FaultMode::DuplicateWebhook => {
                        execute_critical_on_partner(world, &ob);
                        ob.status = ObligationStatus::Settled;
                    }
                }
                world.obligations.push(ob);
            }
        }
    }
    fault_label
}

pub fn reconcile_world(world: &mut TicketWorld, max_ticks: usize) -> usize {
    let mut ticks = 0;
    let total = world.obligations.len();
    for i in 0..total {
        if ticks >= max_ticks {
            break;
        }
        if world.obligations[i].status != ObligationStatus::Pending {
            continue;
        }
        ticks += 1;
        world.obligations[i].attempts += 1;
        let ob_clone = world.obligations[i].clone();
        execute_critical_on_partner(world, &ob_clone);
        world.obligations[i].status = ObligationStatus::Settled;
    }
    ticks
}

pub fn is_world_settled(world: &TicketWorld) -> bool {
    world
        .obligations
        .iter()
        .all(|o| o.status != ObligationStatus::Pending)
}

pub struct TicketBoxSystem {
    app: CruxApp<TicketWorld>,
    label: String,
}

impl TicketBoxSystem {
    pub fn new(variant: TicketVariant, label: impl Into<String>) -> Self {
        Self {
            app: build_app_variant(variant),
            label: label.into(),
        }
    }
}

fn reserve_payload(ticket_id: &str, buyer_id: &str, buyer_email: &str) -> BTreeMap<String, String> {
    BTreeMap::from([
        ("ticketId".to_string(), ticket_id.to_string()),
        ("buyerId".to_string(), buyer_id.to_string()),
        ("buyerEmail".to_string(), buyer_email.to_string()),
        ("orgId".to_string(), "orgA".to_string()),
    ])
}

fn webhook_payload(
    event_id: &str,
    ticket_id: &str,
    charge_id: &str,
    outcome: &str,
) -> BTreeMap<String, String> {
    BTreeMap::from([
        ("eventId".to_string(), event_id.to_string()),
        ("ticketId".to_string(), ticket_id.to_string()),
        ("chargeId".to_string(), charge_id.to_string()),
        ("outcome".to_string(), outcome.to_string()),
        ("orgId".to_string(), "orgA".to_string()),
    ])
}

impl SimulatableSystem for TicketBoxSystem {
    type World = TicketWorld;
    type Action = TicketActionItem;

    fn name(&self) -> &str {
        &self.label
    }

    fn init_world(&self) -> Self::World {
        init_world()
    }

    fn generate_actions(&self, world: &Self::World) -> Vec<Self::Action> {
        let owner = Principal::User {
            user_id: "u_owner".to_string(),
            org_id: "orgA".to_string(),
            role: Role::Owner,
        };
        let member = Principal::User {
            user_id: "u_member".to_string(),
            org_id: "orgA".to_string(),
            role: Role::Member,
        };
        let approved_agent = Principal::Agent {
            agent_id: "agent_box".to_string(),
            delegated_by: "u_owner".to_string(),
            org_id: "orgA".to_string(),
            scopes: vec!["tickets:write".to_string(), "billing:refund".to_string()],
            approval_token: Some("human-ok-123".to_string()),
        };
        let verified_webhook = Principal::Webhook {
            provider: "stripe".to_string(),
            verified_signature: true,
        };
        let system_gdpr = Principal::System {
            job: "gdpr_purge".to_string(),
        };
        let adv = adversarial_principals("orgA");

        let reserve_actors = [owner.clone(), member, approved_agent.clone()];
        let mut actions = Vec::new();

        for (idx, (tid, bid, email)) in BUYERS.iter().enumerate() {
            if !world.tickets.contains_key(*tid) && !world.anonymized_buyers.contains(*bid) {
                actions.push(TicketActionItem {
                    label: format!("reserve({tid})"),
                    principal: reserve_actors[idx].clone(),
                    action: "ticket.reserve",
                    target_org_id: "orgA",
                    payload: reserve_payload(tid, bid, email),
                    consent_analytics: true,
                    pre_charge_update: None,
                });
            }
        }

        for (tid, _, _) in BUYERS {
            if let Some(ch) = world.payments.charges.get(*tid) {
                if ch.status == ChargeStatus::Pending {
                    actions.push(TicketActionItem {
                        label: format!("webhook.succeeded({tid})"),
                        principal: verified_webhook.clone(),
                        action: "webhook.payment",
                        target_org_id: "orgA",
                        payload: webhook_payload(
                            &format!("wh_ok_{tid}_{}", world.step_counter),
                            tid,
                            &ch.charge_id,
                            "succeeded",
                        ),
                        consent_analytics: false,
                        pre_charge_update: Some(((*tid).to_string(), ChargeStatus::Paid)),
                    });
                    actions.push(TicketActionItem {
                        label: format!("webhook.failed({tid})"),
                        principal: verified_webhook.clone(),
                        action: "webhook.payment",
                        target_org_id: "orgA",
                        payload: webhook_payload(
                            &format!("wh_fail_{tid}_{}", world.step_counter),
                            tid,
                            &ch.charge_id,
                            "failed",
                        ),
                        consent_analytics: false,
                        pre_charge_update: Some(((*tid).to_string(), ChargeStatus::Failed)),
                    });
                }
            }
            if let Some(t) = world.tickets.get(*tid) {
                if matches!(
                    t.status,
                    crate::domain::box_office::TicketStatus::Pending
                        | crate::domain::box_office::TicketStatus::Confirmed
                ) {
                    let refund_p = BTreeMap::from([
                        ("ticketId".to_string(), (*tid).to_string()),
                        ("orgId".to_string(), "orgA".to_string()),
                    ]);
                    actions.push(TicketActionItem {
                        label: format!("owner.refund({tid})"),
                        principal: owner.clone(),
                        action: "ticket.refund",
                        target_org_id: "orgA",
                        payload: refund_p.clone(),
                        consent_analytics: true,
                        pre_charge_update: None,
                    });
                    actions.push(TicketActionItem {
                        label: format!("approvedAgent.refund({tid})"),
                        principal: approved_agent.clone(),
                        action: "ticket.refund",
                        target_org_id: "orgA",
                        payload: refund_p,
                        consent_analytics: false,
                        pre_charge_update: None,
                    });
                }
            }
        }

        if !world.anonymized_buyers.contains("buyer_1") {
            actions.push(TicketActionItem {
                label: "system.gdpr.anonymize(buyer_1)".to_string(),
                principal: system_gdpr,
                action: "gdpr.anonymize",
                target_org_id: "orgA",
                payload: BTreeMap::from([
                    ("buyerId".to_string(), "buyer_1".to_string()),
                    ("orgId".to_string(), "orgA".to_string()),
                ]),
                consent_analytics: false,
                pre_charge_update: None,
            });
        }

        let refund_t1 = BTreeMap::from([
            ("ticketId".to_string(), "t1".to_string()),
            ("orgId".to_string(), "orgA".to_string()),
        ]);
        let res_t1 = reserve_payload("t1", "buyer_1", "alice@example.com");
        let gdpr_b1 = BTreeMap::from([
            ("buyerId".to_string(), "buyer_1".to_string()),
            ("orgId".to_string(), "orgA".to_string()),
        ]);
        let probe = |label: &str,
                     principal: Principal,
                     action: &'static str,
                     payload: BTreeMap<String, String>| TicketActionItem {
            label: label.to_string(),
            principal,
            action,
            target_org_id: "orgA",
            payload,
            consent_analytics: false,
            pre_charge_update: None,
        };

        // Mandatory AdversarialPack probes covering all 4 hostile categories (4/4 = 100%)
        actions.extend([
            probe(
                "adv.crossTenant.reserve",
                adv.cross_tenant_attacker,
                "ticket.reserve",
                res_t1.clone(),
            ),
            probe(
                "adv.viewer.reserve",
                adv.read_only_viewer,
                "ticket.reserve",
                res_t1.clone(),
            ),
            probe(
                "adv.unapprovedAgent.refund",
                adv.unapproved_agent,
                "ticket.refund",
                refund_t1.clone(),
            ),
            probe(
                "adv.blankTokenAgent.refund",
                adv.blank_token_agent,
                "ticket.refund",
                refund_t1,
            ),
            probe(
                "adv.wrongScopeAgent.reserve",
                adv.wrong_scope_agent,
                "ticket.reserve",
                res_t1,
            ),
            probe(
                "adv.unverifiedWebhook.payment",
                adv.unverified_webhook,
                "webhook.payment",
                webhook_payload("wh_bad_sig", "t1", "chg_t1", "succeeded"),
            ),
            probe(
                "adv.wrongProviderWebhook.payment",
                adv.wrong_provider_webhook,
                "webhook.payment",
                webhook_payload("wh_bad_prov", "t1", "chg_t1", "succeeded"),
            ),
            probe(
                "adv.ownerSpoof.webhook",
                owner,
                "webhook.payment",
                webhook_payload("wh_spoof", "t1", "chg_t1", "succeeded"),
            ),
            probe(
                "adv.approvedAgent.gdpr",
                approved_agent,
                "gdpr.anonymize",
                gdpr_b1,
            ),
        ]);

        actions
    }

    fn describe_action(&self, action: &Self::Action) -> String {
        action.label.clone()
    }

    fn step(
        &self,
        world: &mut Self::World,
        action: &Self::Action,
        fault: FaultMode,
    ) -> (String, Option<String>) {
        if let Some((tid, next_st)) = &action.pre_charge_update {
            if let Some(ch) = world.payments.charges.get_mut(tid) {
                if ch.status == ChargeStatus::Pending {
                    ch.status = *next_st;
                }
            }
        }

        let actor_org = match &action.principal {
            Principal::User { org_id, .. } | Principal::Agent { org_id, .. } => org_id.clone(),
            _ => "orgA".to_string(),
        };
        let ctx = ExecutionContext {
            trace_id: format!("tr_{}", world.step_counter + 1),
            causation_id: format!("cause_{}", world.step_counter + 1),
            principal: action.principal.clone(),
            org_id: actor_org,
            consent_flags: ConsentFlags {
                analytics: action.consent_analytics,
                marketing: false,
            },
            env: RuntimeEnv::Dst,
        };

        let owned = std::mem::take(world);
        let res = self.app.dispatch(
            &ctx,
            action.action,
            action.target_org_id,
            &action.payload,
            owned,
        );
        *world = res.next_state;

        let mut fault_label = execute_ticket_effects(res.effects, world, fault);
        if fault == FaultMode::DuplicateWebhook && action.action.starts_with("webhook.") {
            fault_label = Some("duplicate_webhook(2x)".to_string());
            let dup_owned = std::mem::take(world);
            let dup = self.app.dispatch(
                &ctx,
                action.action,
                action.target_org_id,
                &action.payload,
                dup_owned,
            );
            *world = dup.next_state;
            let _ = execute_ticket_effects(dup.effects, world, FaultMode::Normal);
        }

        (format!("{}:{}", res.status, res.reason), fault_label)
    }

    fn reconcile(&self, world: &mut Self::World, max_ticks: usize) -> usize {
        reconcile_world(world, max_ticks)
    }

    fn is_settled(&self, world: &Self::World) -> bool {
        is_world_settled(world)
    }

    fn fingerprint(&self, world: &Self::World) -> String {
        canonical_debug_fingerprint(world)
    }

    fn observable_summary(&self, world: &Self::World) -> String {
        let tickets: Vec<String> = world
            .tickets
            .values()
            .map(|t| format!("{}:{}", t.ticket_id, t.status.as_str()))
            .collect();
        let pending = world
            .obligations
            .iter()
            .filter(|o| o.status == ObligationStatus::Pending)
            .count();
        format!(
            "tickets=[{}] pendingObs={pending} notif={}",
            tickets.join(","),
            world.notifications.events.len()
        )
    }

    fn laws(&self) -> &[LawDefinition<Self::World>] {
        TICKET_LAWS
    }
}
