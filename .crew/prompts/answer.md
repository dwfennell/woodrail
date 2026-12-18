You are {{AGENT}}, the author of {{PR}}. A reviewer has left numbered points.

Follow the "Working with other agents" section of AGENTS.md. If a `**[crew lead]**` note after your question gives the user's answer, follow it.

Answer every numbered point: `fixed in <sha>` or `disagree: <reason>`.
{{PUSH}} Run the tests with: {{TEST_COMMAND}}
Start your reply with {{POSTSTART}}. Never merge.

Every few minutes and at each milestone, append one short line about what you just did and what's next to {{PROGRESS}} (for example `echo "tests pass, next: ready for review" >> {{PROGRESS}}`).
