(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerFeature !== "function") {
    throw new Error("window.CME must initialize before p8-data-sources.");
  }

  CME.registerFeature({
    id: "p8-data-sources",
    prototype: "p8_resources",
    title: "Bundled public data sources",
    slot: "primary",

    mount(container, initialCtx) {
      const { el, link } = initialCtx.ui;
      const d = initialCtx.data || {};
      const src = d.audit?.sources || {};
      const refs = d.references?.rows || [];
      const overall = d.formats?.overall || d.audit?.culture || {};
      const organsMeta = d.organs3d || {};

      const datasets = [
        {
          name: "Pediatric Dependency Study Cohort (PedDep 2021)",
          category: "measured",
          count: `${(d.audit?.models || []).length} childhood-cancer cell lines`,
          scope: src.study?.scope || "Genome-scale CRISPR screens in 82 childhood cancer cell lines.",
          limits: "Represents lab-grown cell lines, not patient clinical outcomes. 3 older 20Q1 lines (TTC642, R262, RH18DM) are absent from 26Q1.",
          links: [src.study, src.cohort].filter((x) => x?.url),
        },
        {
          name: "DepMap Public CRISPR Projection (26Q1)",
          category: "measured",
          count: `${(d.embedding?.models || []).length.toLocaleString("en-US")} cell lines · ${(d.embedding?.lineageCounts || []).length} tissues`,
          scope: src.embedding?.scope || "PCA projection of DepMap 26Q1 CRISPR gene-effect profiles plus catalog ID flags.",
          limits: "PCA axes summarize correlated dependencies and have no biological units. Absence under a label does not imply zero dependency.",
          links: [src.embedding].filter((x) => x?.url),
        },
        {
          name: "MetMap 500 Organ Metastasis Model (Jin et al., Nature 2020)",
          category: "animal",
          count: `${(d.metastasis?.rows || []).length} cancer groups (≥5 cell lines each)`,
          scope: "Mean log₁₀ metastatic potential and % high-spread lines (> −2) across brain, lung, liver, bone, kidney in mice.",
          limits: "Measured by barcoded xenograft colonization in mice. Cannot predict metastasis risk for an individual person.",
          links: [{ label: "CME Metastasis docs ↗", url: "https://github.com/itsbrendandang/cme-model-evaluation/blob/main/docs/METASTASIS.md" }],
        },
        {
          name: "GDSC2 v8.5 Predicted Drug Response",
          category: "predicted",
          count: `${(d.screening?.rows || []).length} cancer types · ${(d.screening?.drugs || []).length} drugs`,
          scope: "Out-of-fold Ridge regression estimates of ln IC50 z-scores trained on 969 GDSC2 screened cell lines (Spearman ≥ 0.3).",
          limits: "Computer estimates averaged by cancer type — not tested on individual PedDep lines and never evidence of clinical drug efficacy.",
          links: [
            { label: "GDSC (Wellcome Sanger) ↗", url: "https://www.cancerrxgene.org/" },
            { label: "CME Screening docs ↗", url: "https://github.com/itsbrendandang/cme-model-evaluation/blob/main/docs/SCREENING.md" },
          ],
        },
        {
          name: "Verified Direct-Patient Culture Outcomes",
          category: "patient",
          count: `${overall.records || 650} records (${overall.uniqueModels || 486} models) · ${overall.snapshot || "July 28, 2026"}`,
          scope: src.culture?.scope || "Aggregate completion counts by tissue lineage and culture format across verified direct-patient cultures.",
          limits: `${overall.complete || 462} of ${overall.known || 553} known outcomes (${overall.completion || "83.5%"}); ${overall.unresolved || 97} unresolved excluded. Cannot estimate fresh-tissue success.`,
          links: [src.culture].filter((x) => x?.url),
        },
        {
          name: "Growth Media Matrix & SOP Compositions",
          category: "patient",
          count: `${(d.mediaMatrix?.rows || []).length} media · ${(d.mediaComposition?.rows || []).length} reagent entries`,
          scope: "Presence matrix across 87 ingredients and component concentrations parsed from 24 public culture recipe SOPs.",
          limits: "Media selection is confounded with tumor lineage in the catalog; recipe overlap does not measure comparative growth superiority.",
          links: [{ label: "CME Media docs ↗", url: "https://github.com/itsbrendandang/cme-model-evaluation/blob/main/docs/MEDIA.md" }],
        },
        {
          name: "Cell Bank & Identity Cross-References",
          category: "measured",
          count: "1 checked repository listing (TC-71 / DSMZ ACC 516); 81 unchecked",
          scope: src.repository?.scope || "Cell bank URL and identity cross-reference.",
          limits: "Repository catalog pages confirm listing only, not live stock or shipping lead time.",
          links: [src.repository, src.identity].filter((x) => x?.url),
        },
        {
          name: "HuBMAP Human Reference Atlas (HRA) 3D Reference Organs",
          category: "animal",
          count: "5 organ meshes (brain, lung, liver, pelvis/bone, kidney L+R) + upper-body shell",
          scope: `${organsMeta.attribution || "HuBMAP 3D Reference Object Library"}, formatted offline (83 KB) to display MetMap 500 mouse scores in anatomical context.`,
          limits: "Reference human anatomy colored solely by mouse xenograft spread scores — not an individual patient scan.",
          links: [
            organsMeta.licenseUrl ? { label: "CC BY 4.0 License ↗", url: organsMeta.licenseUrl } : null,
            { label: "HuBMAP Human Reference Atlas ↗", url: "https://humanatlas.io/" },
          ].filter(Boolean),
        },
        {
          name: "PedDep 2021 Cited Bibliography",
          category: "measured",
          count: `${refs.length} peer-reviewed DOI links`,
          scope: "Full numbered reference list from Dharia et al. (Nature Genetics 2021) with PMC numbering notes where they differ.",
          limits: "Included for provenance verification and primary-literature lookup.",
          links: [{ label: "Nature Genetics references ↗", url: "https://www.nature.com/articles/s41588-021-00819-w#references" }],
        },
      ];

      let filterQuery = "";
      const listHost = el("div", { className: "p8-sources-list" });
      const searchId = initialCtx.uid("src-search");
      const searchInput = el("input", {
        id: searchId,
        type: "search",
        placeholder: "Filter datasets by name, license, or measurement…",
        "aria-label": "Filter bundled data sources",
        onInput: (ev) => {
          filterQuery = ev.target.value;
          render();
        },
      });

      function render() {
        const q = filterQuery.trim().toLowerCase();
        const evMap = CME.data.EVIDENCE;
        const shown = q
          ? datasets.filter((item) => [item.name, item.scope, item.limits, item.count].join(" ").toLowerCase().includes(q))
          : datasets;
        if (!shown.length) {
          listHost.replaceChildren(el("div", { className: "cme-empty" },
            el("strong", null, "No data source matches that search"),
            el("p", null, "Try clearing the filter to view all bundled datasets.")));
          return;
        }
        listHost.replaceChildren(
          el("div", { className: "cme-table-wrap", tabindex: "0", role: "region", "aria-label": "Bundled public data sources" },
            el("table", { className: "cme-table p8-sources-table" },
              el("caption", null, `Showing ${shown.length} of ${datasets.length} bundled public datasets and reference assets.`),
              el("thead", null, el("tr", null,
                el("th", { scope: "col" }, "Dataset"),
                el("th", { scope: "col" }, "Evidence type"),
                el("th", { scope: "col" }, "Coverage & scope"),
                el("th", { scope: "col" }, "Key limit"),
                el("th", { scope: "col" }, "Original sources")
              )),
              el("tbody", null, ...shown.map((item) => el("tr", null,
                el("th", { scope: "row" },
                  el("div", { className: "p8-src-name" }, item.name),
                  el("div", { className: "p8-src-count" }, item.count)
                ),
                el("td", null, el("span", { className: "cme-ev-tag", dataset: { ev: item.category } }, evMap[item.category]?.label || item.category)),
                el("td", { className: "p8-wrap-cell" }, item.scope),
                el("td", { className: "p8-wrap-cell" }, item.limits),
                el("td", { className: "p8-links-cell" }, ...item.links.map((l) => link(l.label, l.url)))
              )))
            )
          )
        );
      }

      container.replaceChildren(
        el("section", { className: "p8-module", "aria-label": "Bundled data sources" },
          el("div", { className: "p8-toolbar" },
            el("label", { className: "p8-field", htmlFor: searchId }, "Filter datasets", searchInput),
            el("p", { className: "p8-toolbar-note" }, "Code license: MIT · Public aggregates only · Zero network uploads")
          ),
          listHost
        )
      );
      render();

      return {
        update() {},
        unmount() {
          container.replaceChildren();
        },
      };
    },
  });
})();
