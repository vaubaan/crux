/**
 * A second app for the ticket-box example, the same in the three languages: a waiting list.
 * It shares pure code with the box office (the capacity comes from the box office's own
 * empty state), and it has its own state, actions, policy, laws and simulation.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_CONFIG } from '../src/verify/zones.js';

export type Lang = 'ts' | 'python' | 'rust';

const TS: Record<string, string> = {
  'src/actions/waitlist.ts': `import { defineAction } from '@vaubaan/crux';
import { emptyBoxOffice } from '../domain/tickets.js';

/** Buyers waiting for a seat, in the order they asked. */
export interface Waitlist {
  capacity: number;
  waiting: string[];
}

/** As many places on the list as the venue has seats: the box office says how many. */
export function emptyWaitlist(): Waitlist {
  return { capacity: emptyBoxOffice().capacity, waiting: [] };
}

export const join = defineAction<Waitlist>({
  name: 'waitlist.join',
  about: 'Wait for a seat',
  run: (list, input: { buyerId: string }) => {
    if (list.waiting.includes(input.buyerId)) return { state: list, outcome: 'already_waiting' };
    if (list.waiting.length >= list.capacity) return { state: list, outcome: 'full' };
    list.waiting.push(input.buyerId);
    return { state: list, outcome: 'joined' };
  },
});

export const leave = defineAction<Waitlist>({
  name: 'waitlist.leave',
  about: 'Stop waiting',
  run: (list, input: { buyerId: string }) => {
    if (!list.waiting.includes(input.buyerId)) return { state: list, outcome: 'not_waiting' };
    list.waiting = list.waiting.filter((buyerId) => buyerId !== input.buyerId);
    return { state: list, outcome: 'left' };
  },
});
`,
  'src/laws/waitlist.ts': `import { defineLaw } from '@vaubaan/crux';
import type { Waitlist } from '../actions/waitlist.js';

export const waitlistLaws = [
  defineLaw<Waitlist>({
    id: 'waitlist-bounded',
    statement: 'No more buyers wait than the venue has seats.',
    when: 'always',
    check: (world) => world.state.waiting.length <= world.state.capacity || \`\${world.state.waiting.length} buyers wait for \${world.state.capacity} seats\`,
  }),
  defineLaw<Waitlist>({
    id: 'waiting-once',
    statement: 'A buyer waits at most once.',
    when: 'always',
    check: (world) => new Set(world.state.waiting).size === world.state.waiting.length || \`a buyer waits twice: \${world.state.waiting.join(', ')}\`,
  }),
];
`,
  'src/waitlist-app.ts': `import { defineApp, type Decision, type Principal } from '@vaubaan/crux';
import { emptyWaitlist, join, leave, type Waitlist } from './actions/waitlist.js';
import { waitlistLaws } from './laws/waitlist.js';

export const personas = {
  owner: { kind: 'user', id: 'olivia', tenant: 'acme', roles: ['owner'] },
  seller: { kind: 'user', id: 'sam', tenant: 'acme', roles: ['member'] },
  viewer: { kind: 'user', id: 'vic', tenant: 'acme', roles: ['viewer'] },
} as const satisfies Record<string, Principal>;

function policy(who: Principal, action: string): Decision {
  if (action !== 'waitlist.join' && action !== 'waitlist.leave') return { allow: false, reason: 'unknown_action' };
  const staff = who.kind === 'user' && (who.roles ?? []).some((role) => role === 'owner' || role === 'member');
  return staff ? { allow: true, reason: 'staff' } : { allow: false, reason: 'not_staff' };
}

export const app = defineApp<Waitlist>({
  name: 'waitlist',
  tenant: 'acme',
  init: emptyWaitlist,
  actions: [join, leave],
  policy,
  personas,
  clouds: [],
  fields: { buyerId: 'internal' },
  laws: waitlistLaws,
});
`,
  'src/waitlist-sim.ts': `import { defineSim, type Candidate } from '@vaubaan/crux';
import { app, personas } from './waitlist-app.js';

export default defineSim({
  app,
  fakes: {},
  scenarios: () => {
    const out: Candidate[] = [];
    for (const buyerId of ['b1', 'b2', 'b3']) {
      for (const who of [personas.owner, personas.seller, personas.viewer]) {
        out.push({ label: \`join \${buyerId}\`, action: 'waitlist.join', input: { buyerId }, as: who });
        out.push({ label: \`leave \${buyerId}\`, action: 'waitlist.leave', input: { buyerId }, as: who });
      }
    }
    return out;
  },
});
`,
};

const PYTHON: Record<string, string> = {
  'src/actions/waitlist.py': `from crux import action, step

from domain.tickets import empty_box_office


def empty_waitlist():
    """As many places on the list as the venue has seats: the box office says how many."""
    return {"capacity": empty_box_office()["capacity"], "waiting": []}


@action("waitlist.join", "Wait for a seat")
def join(waitlist, input, ctx):
    if input["buyerId"] in waitlist["waiting"]:
        return step(waitlist, "already_waiting")
    if len(waitlist["waiting"]) >= waitlist["capacity"]:
        return step(waitlist, "full")
    waitlist["waiting"].append(input["buyerId"])
    return step(waitlist, "joined")


@action("waitlist.leave", "Stop waiting")
def leave(waitlist, input, ctx):
    if input["buyerId"] not in waitlist["waiting"]:
        return step(waitlist, "not_waiting")
    waitlist["waiting"] = [buyer for buyer in waitlist["waiting"] if buyer != input["buyerId"]]
    return step(waitlist, "left")
`,
  'src/laws/waitlist.py': `from crux import law


@law("waitlist-bounded", "No more buyers wait than the venue has seats.")
def bounded(world):
    waiting, capacity = len(world.state["waiting"]), world.state["capacity"]
    return waiting <= capacity or f"{waiting} buyers wait for {capacity} seats"


@law("waiting-once", "A buyer waits at most once.")
def once(world):
    waiting = world.state["waiting"]
    return len(set(waiting)) == len(waiting) or f"a buyer waits twice: {', '.join(waiting)}"


waitlist_laws = [bounded, once]
`,
  'src/waitlist_app.py': `from crux import allow, define_app, deny

from actions.waitlist import empty_waitlist, join, leave
from laws.waitlist import waitlist_laws

personas = {
    "owner": {"kind": "user", "id": "olivia", "tenant": "acme", "roles": ["owner"]},
    "seller": {"kind": "user", "id": "sam", "tenant": "acme", "roles": ["member"]},
    "viewer": {"kind": "user", "id": "vic", "tenant": "acme", "roles": ["viewer"]},
}


def policy(who, action, tenant):
    if action not in ("waitlist.join", "waitlist.leave"):
        return deny("unknown_action")
    staff = who["kind"] == "user" and any(role in ("owner", "member") for role in who.get("roles") or [])
    return allow("staff") if staff else deny("not_staff")


app = define_app(
    name="waitlist",
    tenant="acme",
    init=empty_waitlist,
    actions=[join, leave],
    policy=policy,
    personas=personas,
    clouds=[],
    fields={"buyerId": "internal"},
    laws=waitlist_laws,
)
`,
  'src/waitlist_sim.py': `from crux import define_sim

from waitlist_app import app, personas


def scenarios(world):
    out = []
    for buyer_id in ["b1", "b2", "b3"]:
        for who in [personas["owner"], personas["seller"], personas["viewer"]]:
            out.append({"label": f"join {buyer_id}", "action": "waitlist.join", "input": {"buyerId": buyer_id}, "as": who})
            out.append({"label": f"leave {buyer_id}", "action": "waitlist.leave", "input": {"buyerId": buyer_id}, "as": who})
    return out


sim = define_sim(app, fakes={}, scenarios=scenarios)
`,
};

const RUST: Record<string, string> = {
  'src/actions/waitlist.rs': `use crate::domain::tickets::empty_box_office;
use crux::{Action, Ctx, Step, Value};
use serde::{Deserialize, Serialize};

/// Buyers waiting for a seat, in the order they asked.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Waitlist {
    pub capacity: usize,
    pub waiting: Vec<String>,
}

/// As many places on the list as the venue has seats: the box office says how many.
pub fn empty_waitlist() -> Waitlist {
    Waitlist { capacity: empty_box_office().capacity, waiting: Vec::new() }
}

fn buyer(input: &Value) -> String {
    input["buyerId"].as_str().unwrap_or("").to_string()
}

pub fn join() -> Action<Waitlist> {
    Action { name: "waitlist.join", about: "Wait for a seat", run: run_join }
}

fn run_join(mut list: Waitlist, input: Value, _ctx: &Ctx) -> Step<Waitlist> {
    let buyer = buyer(&input);
    if list.waiting.contains(&buyer) {
        return Step::new(list, "already_waiting");
    }
    if list.waiting.len() >= list.capacity {
        return Step::new(list, "full");
    }
    list.waiting.push(buyer);
    Step::new(list, "joined")
}

pub fn leave() -> Action<Waitlist> {
    Action { name: "waitlist.leave", about: "Stop waiting", run: run_leave }
}

fn run_leave(mut list: Waitlist, input: Value, _ctx: &Ctx) -> Step<Waitlist> {
    let buyer = buyer(&input);
    if !list.waiting.contains(&buyer) {
        return Step::new(list, "not_waiting");
    }
    list.waiting.retain(|id| *id != buyer);
    Step::new(list, "left")
}
`,
  'src/waitlist_app.rs': `use crate::actions::waitlist::{empty_waitlist, join, leave, Waitlist};
use crux::{allow, deny, App, Decision, Law, Level, Principal, When, World};

pub fn personas() -> Vec<(&'static str, Principal)> {
    vec![
        ("owner", Principal::new("user", "olivia").tenant("acme").roles(&["owner"])),
        ("seller", Principal::new("user", "sam").tenant("acme").roles(&["member"])),
        ("viewer", Principal::new("user", "vic").tenant("acme").roles(&["viewer"])),
    ]
}

fn policy(who: &Principal, action: &str, _tenant: &str) -> Decision {
    if action != "waitlist.join" && action != "waitlist.leave" {
        return deny("unknown_action");
    }
    if who.kind == "user" && (who.has_role("owner") || who.has_role("member")) {
        allow("staff")
    } else {
        deny("not_staff")
    }
}

fn bounded(world: &World<Waitlist>) -> Result<(), String> {
    let (waiting, capacity) = (world.state.waiting.len(), world.state.capacity);
    if waiting <= capacity {
        return Ok(());
    }
    Err(format!("{waiting} buyers wait for {capacity} seats"))
}

fn once(world: &World<Waitlist>) -> Result<(), String> {
    let waiting = &world.state.waiting;
    let mut seen: Vec<&String> = Vec::new();
    for buyer in waiting {
        if seen.contains(&buyer) {
            return Err(format!("a buyer waits twice: {}", waiting.join(", ")));
        }
        seen.push(buyer);
    }
    Ok(())
}

pub fn app() -> App<Waitlist> {
    App {
        name: "waitlist",
        tenant: "acme",
        init: empty_waitlist,
        actions: vec![join(), leave()],
        policy,
        personas: personas(),
        open: vec![],
        clouds: vec![],
        fields: vec![("buyerId", Level::Internal)],
        laws: vec![
            Law { id: "waitlist-bounded", statement: "No more buyers wait than the venue has seats.", when: When::Always, check: bounded },
            Law { id: "waiting-once", statement: "A buyer waits at most once.", when: When::Always, check: once },
        ],
        outside: vec![],
    }
}
`,
  'src/waitlist_sim.rs': `use crate::actions::waitlist::Waitlist;
use crate::waitlist_app::{app, personas};
use crux::{json, Candidate, Sim, World};

fn scenarios(_world: &World<Waitlist>) -> Vec<Candidate> {
    let mut out = Vec::new();
    for buyer in ["b1", "b2", "b3"] {
        for name in ["owner", "seller", "viewer"] {
            let who = personas().into_iter().find(|(key, _)| *key == name).map(|(_, who)| who).expect("persona");
            out.push(Candidate::new("waitlist.join", &who).label(format!("join {buyer}")).input(json!({ "buyerId": buyer })));
            out.push(Candidate::new("waitlist.leave", &who).label(format!("leave {buyer}")).input(json!({ "buyerId": buyer })));
        }
    }
    out
}

pub fn sim() -> Sim<Waitlist> {
    Sim { app: app(), fakes: vec![], scenarios, settle: |_| vec![], environment: |_| vec![] }
}
`,
};

const SIM: Record<Lang, { box: string; waitlist: string }> = {
  ts: { box: 'src/sim.ts', waitlist: 'src/waitlist-sim.ts' },
  python: { box: 'src/sim.py', waitlist: 'src/waitlist_sim.py' },
  rust: { box: 'src/sim.rs', waitlist: 'src/waitlist_sim.rs' },
};

/** The `join` bug of each language: the full list no longer refuses anyone. */
export const FULL_CHECK: Record<Lang, { file: string; from: string; to: string }> = {
  ts: { file: 'src/actions/waitlist.ts', from: 'list.waiting.length >= list.capacity', to: 'list.waiting.length > list.capacity' },
  python: { file: 'src/actions/waitlist.py', from: 'len(waitlist["waiting"]) >= waitlist["capacity"]', to: 'len(waitlist["waiting"]) > waitlist["capacity"]' },
  rust: { file: 'src/actions/waitlist.rs', from: 'list.waiting.len() >= list.capacity', to: 'list.waiting.len() > list.capacity' },
};

/**
 * Adds the waiting list to a copy of the ticket-box example of that language, and lists both
 * apps in its config (unless `listed` is false). The zones gain the waiting list's app and
 * simulation files.
 */
export function addWaitlist(dir: string, lang: Lang, names: { box?: string; waitlist?: string } = {}, listed = true): void {
  const files = lang === 'ts' ? TS : lang === 'python' ? PYTHON : RUST;
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  }
  if (lang === 'rust') {
    fs.appendFileSync(path.join(dir, 'src/actions/mod.rs'), 'pub mod waitlist;\n');
    const lib = path.join(dir, 'src/lib.rs');
    fs.writeFileSync(
      lib,
      fs
        .readFileSync(lib, 'utf8')
        .replace('pub mod sim;', 'pub mod sim;\npub mod waitlist_app;\npub mod waitlist_sim;')
        .replace('crux::export!(crate::sim::sim);', 'crux::export!(crate::sim::sim, crate::waitlist_sim::sim);'),
    );
  }
  const configFile = path.join(dir, 'crux.config.json');
  const config = JSON.parse(fs.readFileSync(configFile, 'utf8')) as Record<string, unknown>;
  if (listed) {
    delete config.sim;
    config.apps = [
      { name: names.box ?? 'ticket-box', sim: SIM[lang].box },
      { name: names.waitlist ?? 'waitlist', sim: SIM[lang].waitlist },
    ];
  }
  config.zones = {
    spec: [...DEFAULT_CONFIG.zones.spec, 'src/waitlist?app.*'],
    sim: [...DEFAULT_CONFIG.zones.sim, 'src/waitlist?sim.*'],
  };
  fs.writeFileSync(configFile, JSON.stringify(config, null, 2));
}
