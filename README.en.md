# DSH Flow Suite · General-Purpose Workflow Framework & Board

[中文](README.md) · [Full Guide (EN)](docs/GUIDE.en.md) · [完整手册（中文）](docs/GUIDE.zh.md)

> **A general-purpose workflow framework for DeepSeek Harness (DSH): turn the rules you want AI to follow consistently into executable flow definitions—enforced by hard gates, role-separated sign-offs, and per-stage model selection.**

---

## 1. What Is This & When Should You Use It?

**Flow Engine is a general-purpose workflow framework, not a coding-only tool.**

With a simple flow definition, you can model **any structured workflow**—its stages, responsible roles, required deliverables, itemized acceptance criteria, and rollback rules. Once an order starts, the engine doesn't rely on polite prompting; it enforces discipline through **stage gates, itemized sign-offs, role separation, and an append-only event log**.

### What problem does it solve?

When using AI for serious, repeatable, or multi-step work, failure rarely comes from raw model intelligence—it comes from **loss of process control**:

- **Skipping steps**: The agent jumps into execution before requirements or prerequisites are confirmed.
- **"Looks done" illusions**: Output is delivered while key checks, independent reviews, or final acceptance were quietly skipped.
- **Self-approval bias**: The same agent/model both produces and approves the work, missing its own blind spots.
- **Inconsistent model routing**: Different stages benefit from different models (e.g., drafting vs. auditing), but switching manually every turn is tedious and error-prone.
- **Untraceable rework**: When something fails and needs revision, nobody tracks which earlier approvals were invalidated.

### When to use it — and when NOT to

- **Use it for**: Work that needs a **fixed process, long-term discipline, multi-stage/multi-role handoffs, and auditability**—such as software delivery, editorial & fact-checking pipelines, research synthesis, document QA, or any repeatable SOP.
- **Skip it for**: Quick one-off questions, tiny fixes, or ad-hoc tasks where process overhead isn't worth it. (If a tiny change pops up inside a flow-managed project, `flow_skip` lets the lead ask your permission to bypass the flow.)

---

## 2. What's in This Suite?

1. **Flow Engine (`packages/dsh-flow-engine`)**: The general-purpose DSH workflow framework—15 `flow_*` tools, stage & write gates, distinct role signers, append-only audit logs, and a built-in **Flow Models** settings page.
2. **Flow Board (`packages/dsh-flow-board`)**: A read-only sidebar dashboard in DSH with three views—**Overview**, **Flows**, and **Projects**—for tracking active orders, archived history, flow templates, and registered items.
3. **Agent Teaching Layer (`skills/flow-engine-guide` + Built-in Playbook)**: New users don't have to memorize commands. Install the bundled skill and ask your agent *"How do I use Flow Engine?"* or *"Help me design a workflow for my work"*, and the agent guides you step by step.

---

## 3. Key Highlights

| Highlight | In Plain English |
| --- | --- |
| **Domain-Agnostic Workflow Framework** | Every flow is driven by a definition file—not hardwired to coding. Model writing, QA, research, compliance, or software delivery with the same engine. |
| **Hard Gates, Not Polite Hints** | Prior stages must be signed before advancing; orders are project-scoped and freeze a snapshot of the rules at start. Enforced by tooling, not model memory. |
| **Role Separation** | By default, one agent identity cannot sign multiple distinct roles in the same order—separating execution from independent review. |
| **Per-Stage Model Selection (UI Included)** | Open **Settings → Flow Models** in DSH to bind different models to any delegated stage across any flow. Leave blank to use the main session default. Changes affect new orders only. |
| **Clean Rollback & Audit Trail** | Use `flow_correct` to roll back to the earliest affected stage; downstream signatures are invalidated automatically and every event is recorded in append-only logs. |
| **Zero-Config Board via Dedicated Registry** | Flow Engine initializes its own `projects.md` inside its data directory, and Flow Board reads it out of the box—**no hardcoded local paths or external knowledge base needed.** |

---

## 4. Bundled Starter Example: `cfe`

To help you see the framework in action immediately, the package ships with one battle-tested starter template: **`cfe` (Code Delivery)**.

> **Note**: `cfe` is included purely as a working example (because software delivery happens to be the author's primary use case today). **All model routes are intentionally left blank.** You can use `cfe` directly or create workflows for any domain with `flow_new`.

`cfe` demonstrates a typical 5-stage gated loop:

```text
  1. Confirm Scope (PE)       Align on goals, scope, and acceptance before unlocking work
         │
         ▼
  2. Implement & Self-Check (CA)  Delegate to an execution subagent (configurable model)
         │
         ▼
  3. User Trial (PE)          You verify the result first; roll back early before paying for review
         │  (Issues found ──► flow_correct rollback)
         ▼
  4. Independent Review (DC)  Delegate to a separate reviewer subagent (configurable model)
         │
         ▼
  5. Deliver & Register (PE)  Update Flow Engine's projects.md registry, deliver, and archive
```

---

## 5. Install in 3 Steps

> **Compatibility**: Requires DSH `>= 0.2.1-rc.2` (historically tested on `0.2.1-rc.x`; theoretically compatible with `0.2.2-rc.5`).

### Step 1: Clone the repo and link both plugins

Keep the repository in a permanent folder and link both packages using absolute paths:

```bash
dsh plugin --profile desktop add link:<absolute-path>/packages/dsh-flow-engine
dsh plugin --profile desktop add link:<absolute-path>/packages/dsh-flow-board
```

### Step 2: Enable in your profile and restart DSH

1. Ensure `"dsh-flow-engine"` and `"dsh-flow-board"` are in `dsh.profile.bundles` inside `~/.dsh/profiles/desktop/package.json` (skip duplicates).
2. **Restart DSH**.
3. Open a new session and ask: **"List available flows."** Seeing `cfe`—plus **Flow Board** in the sidebar—confirms installation.

### Step 3: Install the Agent Teaching Skill (Recommended)

Copy the entire `skills/flow-engine-guide/` directory into `DSH_HOME/skills/`.

From then on, simply ask:
> **"How do I use Flow Engine?"** or **"Help me design a workflow for my daily process."**

---

## 6. Five-Minute Quickstart

### 1. Turn Your Own SOP into a Flow (Recommended)

Describe your workflow in plain language—no hand-writing YAML required:
- **Editorial pipeline**: *"Create an article workflow: outline first, wait for my approval, draft with one model, fact-check with another, then my final sign-off."*
- **Document QA**: *"Create a proposal audit flow: extract the checklist first, delegate an independent check for risks, then summarize findings for me."*

Your agent confirms the stages, roles, deliverables, and acceptance checklist with you, then saves it via `flow_new`.

### 2. Or Try the Bundled `cfe` Starter

1. *(Optional)* Open **Settings → Flow Models** and pick models for `cfe`'s `implement` and `review` stages (leave blank to use your main session default).
2. Tell your agent: **"Use `cfe` to add a welcome page to my sample project."**
3. Open **Flow Board** in the left sidebar to inspect active orders (**Overview**), flow definitions (**Flows**), and registered entries (**Projects**).

> **Dispatch denied after picking a model?** Choosing a route in Settings does not automatically authorize subagent access. Add that `provider/model` to your DSH subagent `allowedModels` allowlist, restart DSH, and start a new session. See the [Full Guide](docs/GUIDE.en.md).

---

## 7. Repository Layout

```text
dsh-flow-suite/
├── README.md                        # Chinese home page
├── README.en.md                     # English home page (this file)
├── LICENSE                          # MIT License
├── docs/
│   ├── GUIDE.zh.md                  # Complete Chinese guide (humans & agents)
│   └── GUIDE.en.md                  # Complete English guide (humans & agents)
├── skills/
│   └── flow-engine-guide/SKILL.md   # Drop-in bilingual Agent teaching skill
└── packages/
    ├── dsh-flow-engine/             # Workflow framework (15 tools, gates, Flow Models UI, cfe starter)
    └── dsh-flow-board/              # Flow Board dashboard (Overview / Flows / Projects)
```

---

## 8. Full Guide & FAQ

For the 15-tool reference, core concepts (orders, snapshots, gate codes, event logs), `allowedModels` troubleshooting, switching parallel orders (`flow_use`), and custom flow schema rules:

Read the 👉 **[Full Guide (GUIDE.en.md)](docs/GUIDE.en.md)**.

## License

[MIT](LICENSE)
