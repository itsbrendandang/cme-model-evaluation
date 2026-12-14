(() => {
  "use strict";

  if (!window.CME || !window.CME.qc) {
    throw new Error("core/registry.js and core/qc_engine.js must load before p1_audit_workbench/qc.js.");
  }

  const CME = window.CME;
  const { pass, fail } = CME.qc;

  CME.registerQCCheck({
    id: "qc-p1-cohort-retention",
    scope: "p1_audit_workbench",
    category: "Cohort & Screening",
    title: "PedDep 2021 retains 82 models, 82/82 CRISPR screens, 79 26Q1 + 3 archival 20Q1",
    run({ data }) {
      const models = data?.audit?.models;
      if (!Array.isArray(models) || models.length !== 82) {
        return fail(`Expected 82 PedDep 2021 models in audit.json, got ${Array.isArray(models) ? models.length : 0}.`);
      }

      const uniqueIds = new Set(models.map((m) => m?.id).filter(Boolean));
      if (uniqueIds.size !== 82) {
        return fail(`Expected 82 unique model IDs, found ${uniqueIds.size}.`);
      }

      const screened = models.filter((m) => m.screening === "measured");
      if (screened.length !== 82) {
        return fail(`Expected 82/82 models with screening === "measured", got ${screened.length}.`);
      }

      const mapped26Q1 = models.filter((m) => m.mapped === true && m.annotationRelease === "26Q1");
      if (mapped26Q1.length !== 79) {
        return fail(`Expected 79 models with mapped === true and annotationRelease === "26Q1", got ${mapped26Q1.length}.`);
      }

      const unmapped = models.filter((m) => m.mapped === false);
      const expectedArchival = ["R262", "TTC642", "RH18DM"];
      const unmappedNames = new Set(unmapped.map((m) => m.name));
      const all20Q1 = unmapped.every((m) => m.annotationRelease === "20Q1");

      if (
        unmapped.length !== 3 ||
        !all20Q1 ||
        !expectedArchival.every((name) => unmappedNames.has(name))
      ) {
        return fail(
          `Expected exact 3 archival 20Q1 unmapped models (${expectedArchival.join(", ")}), got ${unmapped
            .map((m) => `${m.name}:${m.annotationRelease}`)
            .join(", ")}.`
        );
      }

      return pass(
        "82/82 PedDep models retain measured CRISPR screens: 79 mapped in 26Q1 + 3 archival 20Q1 (R262, TTC642, RH18DM).",
        {
          totalModels: models.length,
          uniqueIds: uniqueIds.size,
          screened: screened.length,
          mapped26Q1: mapped26Q1.length,
          archival20Q1: unmapped.length,
        }
      );
    },
  });

  CME.registerQCCheck({
    id: "qc-p1-repository-traceability",
    scope: "p1_audit_workbench",
    category: "Repository Audit",
    title: "TC-71 DSMZ ACC 516 verified (1/82) and 81 unchecked models cleanly labeled",
    run({ data }) {
      const models = data?.audit?.models || [];
      const listed = models.filter((m) => m.availability === "listed");
      const unknownAvail = models.filter((m) => m.availability === "unknown");

      if (listed.length !== 1) {
        return fail(`Expected exactly 1 model with availability === "listed", got ${listed.length}.`);
      }

      const tc71 = listed[0];
      if (
        tc71.id !== "ACH-000424" ||
        tc71.name !== "TC-71" ||
        tc71.repository !== "DSMZ ACC 516" ||
        !String(tc71.repositoryUrl || "").includes("dsmz.de") ||
        tc71.repositoryChecked !== "2026-12-13"
      ) {
        return fail(`TC-71 verified listing mismatch: ${JSON.stringify(tc71)}`);
      }

      const identityUrl = String(data?.audit?.sources?.identity?.url || "");
      if (!identityUrl.includes("CVCL_2213")) {
        return fail(`Expected data.audit.sources.identity.url to contain "CVCL_2213", got "${identityUrl}".`);
      }

      if (unknownAvail.length !== 81) {
        return fail(`Expected 81 models with availability === "unknown", got ${unknownAvail.length}.`);
      }

      let checkedBadges = 0;
      if (typeof document !== "undefined") {
        const rosterHost = document.querySelector("#cme-workbench-stage .cme-feat-p1-roster-shortlist");
        if (rosterHost) {
          const badges = Array.from(rosterHost.querySelectorAll(".cme-badge"));
          checkedBadges = badges.length;
          const badBadge = badges.find((node) => /\bunverified\b/i.test(node.textContent || ""));
          if (badBadge) {
            return fail(`Found disallowed "Unverified" badge text in mounted roster: "${badBadge.textContent.trim()}".`);
          }
        }
      }

      return pass(
        "1/82 listed (TC-71 ACH-000424, DSMZ ACC 516, Cellosaurus CVCL_2213, checked 2026-12-13) and 81/82 unknown availability cleanly labeled.",
        {
          listedCount: listed.length,
          unknownCount: unknownAvail.length,
          checkedDomBadges: checkedBadges,
        }
      );
    },
  });

  CME.registerQCCheck({
    id: "qc-p1-catalog-denominator",
    scope: "p1_audit_workbench",
    category: "Denominator Separation",
    title: "Individual PedDep growth (0/82) remains separate from catalog baseline (462/553 = 83.5%)",
    run({ data }) {
      const models = data?.audit?.models || [];
      if (models.length !== 82) {
        return fail(`Expected 82 PedDep models to verify 0/82 growth coverage, got ${models.length}.`);
      }
      const unknownGrowth = models.filter((m) => m.growth === "unknown");
      if (unknownGrowth.length !== 82) {
        return fail(`Expected all 82/82 PedDep models to have growth === "unknown", got ${unknownGrowth.length}.`);
      }

      const culture = data?.audit?.culture;
      const overall = data?.formats?.overall;
      if (!culture || !overall) {
        return fail("Missing data.audit.culture or data.formats.overall baseline aggregate.");
      }

      const checkFields = (obj, label) => {
        return (
          obj.complete === 462 &&
          obj.known === 553 &&
          obj.unresolved === 97 &&
          obj.records === 650 &&
          obj.uniqueModels === 486 &&
          obj.snapshot === "July 28, 2026"
        )
          ? null
          : `${label} mismatch: ${JSON.stringify(obj)}`;
      };

      const cultureErr = checkFields(culture, "data.audit.culture");
      if (cultureErr) return fail(cultureErr);

      const overallErr = checkFields(overall, "data.formats.overall");
      if (overallErr) return fail(overallErr);

      const pct = ((100 * 462) / 553).toFixed(1);
      if (pct !== "83.5") {
        return fail(`Expected (100 * 462 / 553).toFixed(1) === "83.5", got "${pct}".`);
      }

      return pass(
        "Individual PedDep growth remains 0/82 unknown, strictly separate from catalog baseline (462/553 = 83.5%, 650 records across 486 models, July 28, 2026).",
        {
          peddepGrowthUnknown: unknownGrowth.length,
          catalogComplete: culture.complete,
          catalogKnown: culture.known,
          catalogPct: pct,
        }
      );
    },
  });

  CME.registerQCCheck({
    id: "qc-p1-state-sync-and-csv",
    scope: "p1_audit_workbench",
    category: "State & Export Safety",
    title: "Shortlist/model state sync and formula-safe CSV quoting pass",
    run({ state }) {
      const st = state || CME.state;
      const escapeCsvCell = CME.ui?.escapeCsvCell;
      if (typeof escapeCsvCell !== "function") {
        return fail("CME.ui.escapeCsvCell is unavailable.");
      }

      const csvCases = [
        ["=SUM(A1)", "\"'=SUM(A1)\""],
        ["+1+1", "\"'+1+1\""],
        ["-cmd", "\"'-cmd\""],
        ["@SUM(1,2)", "\"'@SUM(1,2)\""],
      ];
      for (const [input, expected] of csvCases) {
        const actual = escapeCsvCell(input);
        if (actual !== expected) {
          return fail(`CSV formula escaping failed for "${input}": expected ${expected}, got ${actual}.`);
        }
      }

      const prior = st.get();
      const targetId = "ACH-000039";
      const wasShortlisted = Array.isArray(prior.shortlist) && prior.shortlist.includes(targetId);

      try {
        st.set({ selectedModelId: targetId });
        if (st.get().selectedModelId !== targetId) {
          return fail(`Failed to sync selectedModelId to "${targetId}".`);
        }

        st.toggleShortlist(targetId);
        const afterToggle = st.get().shortlist;
        if (afterToggle.includes(targetId) !== !wasShortlisted) {
          return fail(`toggleShortlist("${targetId}") did not update shortlist state as expected.`);
        }
      } finally {
        st.set({
          selectedModelId: prior.selectedModelId,
          shortlist: prior.shortlist,
        });
      }

      return pass(
        "CSV formula-injection quoting (=, +, -, @) and selectedModelId/shortlist state sync verified with clean state restore.",
        {
          csvCasesTested: csvCases.length,
          restoredModelId: prior.selectedModelId,
          restoredShortlistCount: Array.isArray(prior.shortlist) ? prior.shortlist.length : 0,
        }
      );
    },
  });
})();
