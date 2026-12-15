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

  function buildKpiCard(ui, label, value, detail) {
    return ui.el("div", {className: "p5-kpi-card"},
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
        ? `${matches.length} of ${allRows.length} references match “${term}”.`
        : `Showing all ${allRows.length} references.`;
    }
    if (!matches.length) {
      listEl.replaceChildren(
        ui.el("li", {className: "p5-bib-item p5-bib-empty"},
          "No reference matches. Try an author surname, a word from the title, a journal or a year.")
      );
      return;
    }
    listEl.replaceChildren(...matches.map((row) => {
      const number = Number.isFinite(row.number) ? row.number : null;
      const pmcDiffers = row.pmc && String(row.pmc) !== String(row.number);
      return ui.el("li", {className: "p5-bib-item"},
        ui.el("span", {className: "p5-bib-number"}, number === null ? "–" : `${number}.`),
        ui.el("span", {className: "p5-bib-citation"},
          row.citation || "Untitled reference",
          pmcDiffers ? ui.el("span", {className: "p5-bib-pmc"}, ` (no. ${row.pmc} in the PMC copy)`) : null,
          " ",
          isSafeHttpUrl(row.url)
            ? ui.link(`Open reference${number === null ? "" : ` ${number}`} ↗`, row.url)
            : ui.el("span", {className: "p5-bib-pmc"}, "No link available")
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
          ui.el("strong", null, "Everything on this page is computed in your browser."),
          ` External network requests: ${count(extCount)} · local data lookups: ${count(lookups)} · rows read: ${count(t?.totalRowsScanned)}`
        );
      }

      const searchId = ctx.uid("bib-search");
      const bibStatusEl = ui.el("p", {className: "p5-bib-status", role: "status"});
      const bibListEl = ui.el("ol", {className: "p5-bib-list", tabindex: "0", "aria-label": "References"});
      renderBibliographyItems(ui, bibListEl, bibStatusEl, refs, "");

      container.replaceChildren(ui.el("section", {className: "p5-tool-inspector", "aria-label": "Data at a glance"},
        ui.el("dl", {className: "p5-kpi-row"},
          buildKpiCard(ui, "Cancer cell models on the map", count(models),
            `DepMap 26Q1 release${tissues ? ` · ${tissues} tissue types` : ""}`),
          buildKpiCard(ui, "Patient-sample cultures that expanded", culturePct,
            culture ? `${count(culture.complete)} of ${count(culture.known)} with a known outcome` : "Catalog outcomes unavailable"),
          buildKpiCard(ui, "Drugs with predicted sensitivity", count(drugs),
            `for ${diseaseGroups} cancer types · computer predictions`),
          buildKpiCard(ui, "Culture media recipes", count(media),
            `${count(reagentRows)} reagent entries with supplier details`)
        ),
        privacyBannerEl,
        ui.el("details", {className: "p5-bib-details"},
          ui.el("summary", null, `Reference list of the pediatric cell-line study (Dharia et al. 2021) · ${refs.length} works`),
          ui.el("div", {className: "p5-bib-content"},
            ui.el("div", {className: "p5-bib-controls"},
              ui.el("label", {htmlFor: searchId, className: "p5-search-label"}, `Search the ${refs.length} references`),
              ui.el("input", {
                id: searchId,
                type: "search",
                autocomplete: "off",
                placeholder: "Author, title word, journal or year",
                onInput: (ev) => renderBibliographyItems(ui, bibListEl, bibStatusEl, refs, ev.target.value),
              })
            ),
            ui.el("p", {className: "p5-bib-note"},
              "Numbered as in the ",
              ui.link("Nature Genetics article ↗", NATURE_REFS_URL),
              ". The PubMed Central (PMC) copy numbers some entries differently; that number is shown where it differs."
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
