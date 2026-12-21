# boat — one-click boat.dev capacity

Install, secure-save the boat.dev API key into Geode
(`geode://fungos/boat/api-key`, profile `boat-dev`), and the fleet can
scale ephemeral nodes with consent-bound, budget-capped plans.
`boat.plan` is read-only; `boat.scale`/`boat.stop` require bound
approval on the plan digest. Included plan hours are spent first;
overage needs explicit approval. Every scale/stop writes a Records
receipt. See `wit/boat.wit` and `tools/policy.py`.
