(() => {
  "use strict";

  const CME = window.CME;
  if (!CME) throw new Error("window.CME must load before tool_trace_inspector.js.");

  const FEATURE_ID = "p5-tool-trace-inspector";
  const NATURE_REFS_URL = "https://www.nature.com/articles/s41588-021-00819-w#references";

  function isSafeHttpUrl(url) {
    return typeof url === "string" && /^https?:\/\//i.test(url.trim());
  }

  function filterReferences(rows, query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) => {
      const hay = [
        String(row.number ?? ""),
        String(row.pmc ?? ""),
        row.citation || "",
        row.url || "",
      ].join(" ").toLowerCase();
      return hay.includes(q);
    });
  }

  function buildKpiCard(ui, label, value, detail, tooltip) {
    return ui.el("div", {className: "p5-kpi-card", title: tooltip || null},
      ui.el("dt", {className: "p5-kpi-label"}, label),
      ui.el("dd", {className: "p5-kpi-value"}, value),
      ui.el("dd", {className: "p5-kpi-sub"}, detail)
    );
  }

  function renderBibliographyItems(ui, listEl, statusEl, allRows, query) {
    const term = String(query || "").trim();
    const matches = filterReferences(allRows, term);
    if (statusEl) {
      statusEl.textContent = term
        ? `${matches.length} of ${allRows.length} papers match “${term}”.`
        : `Showing all ${allRows.length} papers.`;
    }
    if (!matches.length) {
      listEl.replaceChildren(
        ui.el("li", {className: "p5-bib-item p5-bib-empty"},
          "No paper matches that search. Try an author's last name, a word from the title, a journal name, or a year.")
      );
      return;
    }
    listEl.replaceChildren(...matches.map((row) => {
      const number = Number.isFinite(row.number) ? row.number : null;
      const pmcDiffers = row.pmc && String(row.pmc) !== String(row.number);
      return ui.el("li", {className: "p5-bib-item"},
        ui.el("span", {className: "p5-bib-number"}, number === null ? "–" : `${number}.`),
        ui.el("span", {className: "p5-bib-citation"},
          row.citation || "Untitled paper",
          pmcDiffers ? ui.el("span", {className: "p5-bib-pmc"}, ` (number ${row.pmc} in the free PubMed Central copy)`) : null,
          " ",
          isSafeHttpUrl(row.url)
            ? ui.link(`Read paper${number === null ? "" : ` ${number}`} ↗`, row.url)
            : ui.el("span", {className: "p5-bib-pmc"}, "No web link available")
        )
      );
    }));
  }

  CME.registerFeature({
    id: FEATURE_ID,
    prototype: "p5_local_copilot_hub",
    title: "Data at a glance",
    slot: "summary",

    mount(container, ctx) {
      const {ui, data} = ctx;
      const count = (n) => (Number(n) || 0).toLocaleString("en-US");
      const refs = Array.isArray(data?.references?.rows) ? data.references.rows : [];
      const models = data?.embedding?.models?.length ?? 0;
      const tissues = data?.embedding?.lineageCounts?.length ?? 0;
      const culture = data?.formats?.overall || data?.audit?.culture;
      const culturePct = culture?.known ? `${ui.formatNum(100 * culture.complete / culture.known, 1)}%` : "—";
      const drugs = data?.screening?.drugs?.length ?? 0;
      const diseaseGroups = data?.screening?.rows?.length ?? 0;
      const media = data?.mediaMatrix?.rows?.length ?? 0;
      const reagentRows = data?.mediaComposition?.rows?.length ?? 0;
      const privacyBannerEl = ui.el("p", {className: "p5-privacy-banner"});

      function showTelemetry(t) {
        const extCount = Number(t?.externalCalls) || 0;
        const lookups = Number(t?.queryCount) || 0;
        privacyBannerEl.replaceChildren(
          ui.el("strong", null, "Private by design — everything runs on your own device."),
          ` Data sent over the internet: ${count(extCount)} · local searches run: ${count(lookups)} · data rows checked: ${count(t?.totalRowsScanned)}`
        );
      }

      const searchId = ctx.uid("bib-search");
      const bibStatusEl = ui.el("p", {className: "p5-bib-status", role: "status"});
      const bibListEl = ui.el("ol", {className: "p5-bib-list", tabindex: "0", "aria-label": "Research papers cited by PedDep 2021"});
      renderBibliographyItems(ui, bibListEl, bibStatusEl, refs, "");

      container.replaceChildren(ui.el("section", {className: "p5-tool-inspector", "aria-label": "Data at a glance"},
        ui.el("p", {className: "p5-section-intro"},
          "These four numbers show how much public cancer-model data is built into this page, so you can see what evidence is available before asking a question."),
        ui.el("dl", {className: "p5-kpi-row"},
          buildKpiCard(
            ui,
            "Lab-grown cancer cell lines mapped",
            count(models),
            `From DepMap (early-2026 release, 26Q1)${tissues ? ` · ${tissues} body tissues` : ""}`,
            "DepMap is a public research database of CRISPR gene-switching experiments on about 1,200 cancer cell lines. 26Q1 is its early-2026 release."
          ),
          buildKpiCard(
            ui,
            "Patient-sample cultures that grew enough to share",
            culturePct,
            culture ? `${count(culture.complete)} of ${count(culture.known)} reached “expansion complete”` : "Lab growth records unavailable",
            "“Expansion complete” means the patient-sample culture grew enough in the lab to be stored and shared with researchers."
          ),
          buildKpiCard(
            ui,
            "Drugs with computer effect estimates",
            count(drugs),
            `Estimated for ${diseaseGroups} cancer types · not tested in patients`,
            "Computer estimates of how strongly each drug would affect cancer cells in a lab dish (predicted z-scores). Not lab results for these models and not medical advice."
          ),
          buildKpiCard(
            ui,
            "Growth media recipes (nutrient liquid)",
            count(media),
            `${count(reagentRows)} listed ingredients with supplier details`,
            "Growth media is the nutrient liquid cancer cells are grown in. Each written lab recipe (SOP) lists its ingredients and suppliers."
          )
        ),
        privacyBannerEl,
        ui.el("details", {className: "p5-bib-details"},
          ui.el("summary", null, `Research papers cited by the 2021 childhood-cancer study (PedDep 2021, Dharia et al.) · ${refs.length} papers`),
          ui.el("div", {className: "p5-bib-content"},
            ui.el("p", {className: "p5-bib-note"},
              `Browse or search all ${refs.length} scientific papers cited by PedDep 2021 (a 2021 study of 82 childhood-cancer cell lines) to check the original research. Papers are numbered as in the `,
              ui.link("Nature Genetics journal article ↗", NATURE_REFS_URL),
              ". The free PubMed Central (PMC) public copy numbers a few papers differently; we show that number when it differs."
            ),
            ui.el("div", {className: "p5-bib-controls"},
              ui.el("label", {htmlFor: searchId, className: "p5-search-label"}, `Search these ${refs.length} papers`),
              ui.el("input", {
                id: searchId,
                type: "search",
                autocomplete: "off",
                placeholder: "Author last name, title word, journal, or year",
                onInput: (ev) => renderBibliographyItems(ui, bibListEl, bibStatusEl, refs, ev.target.value),
              })
            ),
            bibStatusEl,
            bibListEl
          )
        )
      ));

      showTelemetry(data?.getTelemetry?.());
      const unsubscribe = data?.subscribeTelemetry?.(showTelemetry);
      return {
        update() {},
        unmount() {
          unsubscribe?.();
          container.replaceChildren();
        },
      };
    },
  });
})();
