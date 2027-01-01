# Cadence Focus & Leaderboard Scoring Review

## 1. Context & Constraints
- The weighted **Leaderboard Formula** in [`packages/shared/src/scoring.ts`](../packages/shared/src/scoring.ts) remains unchanged:
  - `40%` On-Time Completion Rate
  - `30%` Verified Session Focus Score
  - `15%` Active On-Time Streak (normalized to 7 days)
  - `15%` Estimate Accuracy
  - `-5 pts` per Deadline Slip, `-2 pts` per Overdue Hour
- Missing or unverified activity now contributes **`0`** positive points (never `100%`) so unverified or inactive accounts cannot beat verified workers.

---

## 2. Consequences of Giving Neutral Activity 70% Credit
Legacy focus formula:
$$\text{LegacyFocus} = \frac{P + 0.7N}{P + N + D + I} \times 100 \quad (\text{and } 100 \text{ when } P+N+D+I = 0)$$

When unclassified websites and extension-missing browser sessions default to `neutral` (`0.7`), the table below shows the real distortion across 60-minute sessions (generated deterministically by `compareFocusScoringScenarios()` in `packages/shared/src/focus.ts`):

| Session Scenario | Productive | Neutral / Unclassified | Distracted | Unverified | Legacy Score | Current Integrity Score (Cov%) | Proposed Strict Score (`N = 0%`) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 60m verified productive (e.g. `Code.exe`) | 60m | 0m | 0m | 0m | **100%** | **100%** (100% cov) | **100%** |
| 60m unclassified browsing (extension ON, unknown site) | 0m | 60m | 0m | 0m | **70%** | **70%** (100% cov) | **0%** |
| 60m browser (extension disabled / missing) | 0m | 0m | 0m | 60m | **70% / 100%** | **Unverified (`null`)** (0% cov) | **Unverified (`null`)** |
| 30m productive + 30m neutral | 30m | 30m | 0m | 0m | **85%** | **85%** (100% cov) | **50%** |
| 30m productive + 30m distracted (`youtube.com` fg) | 30m | 0m | 30m | 0m | **50%** | **50%** (100% cov) | **50%** |
| 60m all distracted | 0m | 0m | 60m | 0m | **0%** | **0%** (100% cov) | **0%** |
| 0m recorded telemetry | 0m | 0m | 0m | 0m | **100%** | **Insufficient data (`null`)** (0% cov) | **Insufficient data (`null`)** |

### Why 70% Neutral Credit Is Exploitable
1. Visiting obscure/unlisted procrastination domains (new entertainment, blogs, shopping sites not yet added to `focus_rules`) yields **70% focus** — beating someone who spent 30m coding deeply + 30m taking a distraction break (`50%`)!
2. Previously, disabling the browser extension fell back to `neutral` (`70%`), rewarding tampering. (Fixed now: browser intervals without extension domain evidence are classified `'unverified'` and earn **0%** credit.)

---

## 3. Proposed Revision for Focus Score (Not Yet Activated Silently)
To eliminate automatic productivity credit for unknown websites while staying fair to legitimate coordination apps:

1. **Split `neutral` into two explicit classifications**:
   - `neutral_work` (explicitly configured team coordination tools like `slack`, `discord`, `teams`): **eligible for `0.5` or neutral-excluded treatment**.
   - `unclassified_domain` (browser domain present, not in `focus_rules` and not in `task_work_overrides`): **`0%` productivity credit** until a teammate classifies the domain in Focus Rules or adds a transparent Task Work Override.
2. **Adopt Strict Verified Focus alongside Coverage**:
   $$\text{StrictFocus} = \frac{P}{P + N_{\text{unclassified}} + D + I + U} \times 100$$
   - Computed and exposed today as `strictFocusScore` on `SessionFocusMetrics` without silently overriding `focusScore`.
   - Once the 3-person team approves switching leaderboard weighting from `weightedFocusScore` to `strictFocusScore`, unclassified domains will contribute `0%` instead of `70%`.
