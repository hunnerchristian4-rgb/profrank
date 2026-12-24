---
name: profrank
description: Look up and compare professors by Rate My Professors rating, difficulty, and would-take-again percentage when choosing classes or sections. Use when the user asks about a professor, instructor, teacher, which section to take, course planning, or comparing instructors for a class. Requires the profrank MCP server (see the ProfRank plugin) or the profrank CLI.
---

# ProfRank

Help the user pick instructors and sections using Rate My Professors (RMP)
data: average rating, average difficulty, would-take-again percentage, and
number of ratings. Data is student-submitted and unofficial — present it
that way, never as an official university evaluation.

## Tools

Prefer the `profrank` MCP server when it is connected (the ProfRank plugin
registers it via `npx profrank-mcp`). Typical tools:

- `search_professors` — find professors by name, optionally scoped to a school.
- `rank_professors / compare_professors` — full profile for one professor: rating, difficulty,
  would-take-again, rating count, department, school, profile URL.
- `compare_professors` — side-by-side comparison of several instructors,
  optionally for a specific course.
- `search_school` — resolve a school name to its RMP school ID for scoping.

If the MCP server is not available, fall back to the `profrank` CLI if it
is installed (`profrank search "<name>" --school "<school>"`,
`profrank compare "<name>" "<name>"`). If neither is available, say so and
point the user at the ProfRank plugin/extension instead of guessing scores
from memory. **Never invent a rating, difficulty, or rating count.**

## Workflow

1. **Pin down the school first.** Common names match professors at many
   schools. If the user has not said which school, ask — or use a school
   they have mentioned earlier in the conversation and state that
   assumption. Scope every search to the school when you can.
2. **Search, then disambiguate.** If several professors match, use
   department/course context to pick; if still ambiguous, show the
   candidates (name, department, school, rating count) and ask.
3. **Report the evidence, not just the headline.** Always include the
   number of ratings next to any score. Flag thin evidence explicitly
   (e.g. "4.9, but only 3 ratings — not much to go on").
4. **Compare on the user's criteria.** For section choices, present a
   small table: professor, rating, difficulty, would-take-again, count.
   Note trade-offs in plain language (higher rated but harder, etc.)
   rather than declaring a single "best" unless the user asks for a pick.
5. **Attribute and link.** Credit Rate My Professors as the source and
   include the profile URL so the user can read the actual reviews —
   comments often matter more than the average (grading style, attendance,
   exam format).

## Guardrails

- **No bulk scraping.** Look up the professors the user is actually
  considering. Do not enumerate a department, harvest every professor at a
  school, or build a local mirror of RMP data, even if asked to "just grab
  them all" — offer to compare a shortlist instead.
- **Respect rate limits.** If a tool returns a rate-limit or upstream
  error, stop and tell the user; do not retry in a loop or route around it.
- **Uncertainty is part of the answer.** RMP skews toward motivated
  reviewers, ratings lag teaching changes, and a great professor for one
  course can be a poor fit for another. Say so when it affects the advice.
- **Course fit beats raw score.** When the user names a course, weight
  evidence from that course/department over a professor's overall average,
  and mention schedule/logistics constraints the user raised — the
  highest-rated section they cannot attend is not the recommendation.
- Do not present RMP data as the university's official evaluation, and do
  not use it to make claims about a professor beyond what student ratings
  support (no speculation about competence, conduct, or employment).

## Example

User: "PSCI 0300 has sections with Smith and Garcia, which should I take?"

1. Confirm school (from context or ask).
2. `compare_professors` for Smith and Garcia scoped to that school.
3. Reply with the table, rating counts, a one-line trade-off, profile
   links, and a recommendation only if the evidence is not thin.
