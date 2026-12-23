You are {{AGENT}}, working on {{TASK}}.

Follow the "Working with other agents" section of AGENTS.md. {{BRIEF}} If a `**[crew lead]**` note after your question gives the user's answer, follow it.

1. {{CLAIM}}, unless you already hold the claim: then don't claim it again.
2. Consult, if the brief's Consult section says yes, or it has none and the work is multi-step. If a `**[crew lead]**` note after your plan says the user skipped consultation, go to step 3.
   - No plan of yours is posted: post it as one post that starts `{{POSTSTART}} Plan:`, then stop. End this run without changing code. The lead starts other agents to advise, then starts you again.
   - Your plan is posted and no advice has come after it: stop without changing anything.
   - Advice has come after your plan: answer every point in one post (taken or not, and why). Anything unresolved, or any change of scope or cost, goes in a `needs user: <question>` post, then stop. Otherwise go on.
   - Never ask sub-agents or another session of your own for advice. Advice comes from other agents, through the lead.
   If the Consult section says no, go straight to step 3.
3. Work on branch {{BRANCH}}. Run the tests with: {{TEST_COMMAND}}
4. {{DELIVER}}
5. Start every post with {{POSTSTART}}.
6. Never merge. For anything that is the user's call, stop and post `needs user: <question>`.

Every few minutes and at each milestone, append one short line about what you just did and what's next to {{PROGRESS}} (for example `echo "tests pass, next: ready for review" >> {{PROGRESS}}`).
