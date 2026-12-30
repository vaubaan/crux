//! Crux Core Primitives for Rust — parity with TypeScript and Python.
//! Review the crux. Prove the rest.
//! Rust's exhaustive `match` on `CallOutcome<T>` statically enforces handling `AmbiguousTimeout`.

use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DataClassification {
    Public,
    Internal,
    Pii,
    Secret,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CallOutcome<T> {
    Ok(T),
    Rejected { code: String, retryable: bool },
    AmbiguousTimeout,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Owner,
    Member,
    Viewer,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RuntimeEnv {
    Dst,
    Preview,
    Staging,
    Prod,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Principal {
    User {
        user_id: String,
        org_id: String,
        role: Role,
    },
    Agent {
        agent_id: String,
        delegated_by: String,
        org_id: String,
        scopes: Vec<String>,
        approval_token: Option<String>,
    },
    Webhook {
        provider: String,
        verified_signature: bool,
    },
    System {
        job: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct ConsentFlags {
    pub analytics: bool,
    pub marketing: bool,
}

#[derive(Debug, Clone)]
pub struct ExecutionContext {
    pub trace_id: String,
    pub causation_id: String,
    pub principal: Principal,
    pub org_id: String,
    pub consent_flags: ConsentFlags,
    pub env: RuntimeEnv,
}

#[derive(Debug, Clone)]
pub enum Effect {
    Critical {
        obligation_id: String,
        idempotency_key: String,
        cloud: String,
        command: String,
        payload: BTreeMap<String, String>,
        version: String,
    },
    Sink {
        cloud: String,
        event: String,
        payload: BTreeMap<String, String>,
        requires_consent: bool,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ObligationStatus {
    Pending,
    Settled,
    Compensated,
}

#[derive(Debug, Clone)]
pub struct PendingObligation {
    pub id: String,
    pub cloud: String,
    pub command: String,
    pub payload: BTreeMap<String, String>,
    pub idempotency_key: String,
    pub version: String,
    pub created_at_step: usize,
    pub status: ObligationStatus,
    pub attempts: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PolicyEffect {
    Permit,
    Forbid,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PolicyDecision {
    pub effect: PolicyEffect,
    pub reason: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LawKind {
    Safety,
    Security,
    Gdpr,
    Liveness,
}

pub struct LawDefinition<W> {
    pub name: &'static str,
    pub kind: LawKind,
    pub description: &'static str,
    pub check: fn(&W) -> Result<(), String>,
}

impl<W> Clone for LawDefinition<W> {
    fn clone(&self) -> Self {
        *self
    }
}

impl<W> Copy for LawDefinition<W> {}

#[derive(Debug, Clone)]
pub struct McpWidgetManifest {
    pub id: &'static str,
    pub resource_uri: &'static str,
    pub mime_type: &'static str,
    pub allowed_domains: &'static [&'static str],
    pub canonical_states: &'static [&'static str],
    pub has_text_fallback: bool,
}
