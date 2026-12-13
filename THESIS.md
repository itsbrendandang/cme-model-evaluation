# Thesis

**Cancer model data should be open, and the people who need it most should get it first.**

## The problem

Research labs turn patient tumors into living cancer models, then grow them, sequence
them and screen them against drugs. Researchers can use those results to choose models for follow-up studies.

Today the first users of that work are usually pharmaceutical partners. The public,
including the patients whose tissue made the models possible, waits for publications,
repository deposits and data releases, or never gets access at all. In the verified
catalog analyzed here, 462 of 765 models (60%) are not yet available from any public
repository.

For a rare cancer this matters most. There may be no standard of care, no trials and
no published screens. A family researching their own diagnosis has nowhere to start.

## What we're building

1. **Open data on how models are made.** Which tumors grow, in what media, how long it
   takes and where it fails, so more labs can make models of rare cancers.
2. **Open media recipes.** Machine-readable compositions so anyone can reproduce the
   conditions.
3. **AI drug screening.** Estimate drug response in research models using public screens
   (GDSC now; DepMap and PRISM next).
4. **A local, open-source assistant.** Runs on your own computer with an open-weight
   model, so your medical data never leaves your machine. It helps you understand your
   cancer, find relevant models and drug evidence, and plan questions and options to
   take to your oncologist. See [ROADMAP.md](ROADMAP.md).

## Principles

- **Open by default.** Code, derived tables and methods are public.
- **Local first.** Personal health data stays on the user's device.
- **Evidence, not advice.** Every suggestion cites its source and confidence; the
  oncologist decides.
- **Rare cancers first.** Optimize for the diagnoses with the least existing support.
