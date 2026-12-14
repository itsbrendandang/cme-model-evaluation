(() => {
  "use strict";

  const CME = window.CME;
  if (!CME || typeof CME.registerQCCheck !== "function") {
    throw new Error("core/registry.js must load before p2_rare_cancer_navigator/qc.js.");
  }

  const PROTO_ID = "p2_rare_cancer_navigator";

  function pass(detail, metrics) {
    return { status: "pass", detail, metrics };
  }

  function warn(detail, metrics) {
    return { status: "warn", detail, metrics };
  }

  function fail(detail, metrics) {
    return { status: "fail", detail, metrics };
  }

  function makeScratchHost() {
    const node = CME.ui.el("div", {
      style: "position:absolute;left:-99999px;top:-99999px;width:960px;",
      "aria-hidden": "true",
    });
    document.body.appendChild(node);
    return node;
  }

  function isValidHttpsUrl(raw, prefix = "https://") {
    if (typeof raw !== "string" || !raw.startsWith(prefix)) return false;
    try {
      const parsed = new URL(raw);
      return parsed.protocol === "https:" && parsed.hostname.length > 0;
    } catch {
      return false;
    }
  }

  function hasAccessibleLabel(ctrl, root) {
    if (!ctrl) return false;
    if (ctrl.tagName === "BUTTON" && ctrl.textContent && ctrl.textContent.trim().length > 0) {
      return true;
    }
    if (
      (ctrl.getAttribute("aria-label") && ctrl.getAttribute("aria-label").trim()) ||
      (ctrl.getAttribute("aria-labelledby") && ctrl.getAttribute("aria-labelledby").trim()) ||
      (ctrl.getAttribute("title") && ctrl.getAttribute("title").trim()) ||
      ctrl.closest("label")
    ) {
      return true;
    }
    if (ctrl.id && root) {
      return Array.from(root.querySelectorAll("label[for]")).some(
        (lbl) => lbl.htmlFor === ctrl.id && lbl.textContent && lbl.textContent.trim().length > 0
      );
    }
    return false;
  }

  CME.registerQCCheck({
    id: "qc-p2-medical-disclaimer",
    scope: PROTO_ID,
    category: "Patient Safety",
    title: "Prototype and patient-facing modules state 'Not Medical Advice' without mutating state on mount",
    run({ data }) {
      const proto = CME.getPrototype(PROTO_ID);
      if (!proto || typeof proto.evidenceDisclaimer !== "string") {
        return fail(`Prototype '${PROTO_ID}' is missing or has no evidenceDisclaimer.`);
      }
      if (!proto.evidenceDisclaimer.toLowerCase().includes("not medical advice")) {
        return fail("Prototype evidenceDisclaimer must explicitly contain 'Not Medical Advice'.");
      }

      if (typeof document === "undefined") {
        return warn("Prototype evidenceDisclaimer verified; document unavailable for mount verification.");
      }

      const targetFeatures = ["p2-diagnosis-summary", "p2-oncologist-brief"];
      const missing = targetFeatures.filter((id) => !CME.getFeature(id));
      if (missing.length) {
        return fail(`Required P2 patient-facing feature(s) not registered: ${missing.join(", ")}.`);
      }

      const scratch = makeScratchHost();
      const handles = [];
      const issues = [];

      try {
        for (const featureId of targetFeatures) {
          const feat = CME.getFeature(featureId);
          const host = CME.ui.el("div");
          scratch.appendChild(host);

          const beforeDisease = CME.state.get().selectedDisease;
          const handle = CME.mountFeature(featureId, host, {
            prototypeId: PROTO_ID,
            variant: feat.defaultVariant,
            data,
            sandbox: true,
          });
          handles.push(handle);
          const afterDisease = CME.state.get().selectedDisease;

          if (handle.status !== "ok") {
            issues.push(`${featureId} failed to mount: ${handle.error?.message || "unknown error"}`);
            continue;
          }
          if (afterDisease !== beforeDisease) {
            issues.push(`${featureId} synchronously mutated selectedDisease during mount() (${JSON.stringify(beforeDisease)} -> ${JSON.stringify(afterDisease)}).`);
          }

          const disclaimers = Array.from(host.querySelectorAll('[data-patient-disclaimer="true"]'));
          if (!disclaimers.length) {
            issues.push(`${featureId} did not render [data-patient-disclaimer="true"].`);
          } else {
            const hasNotMedicalAdvice = disclaimers.some((node) =>
              (node.textContent || "").toLowerCase().includes("not medical advice")
            );
            if (!hasNotMedicalAdvice) {
              issues.push(`${featureId} [data-patient-disclaimer="true"] text lacks 'Not Medical Advice'.`);
            }
          }
        }
      } finally {
        for (const handle of handles) {
          try {
            handle.unmount();
          } catch {
            // Ensure complete cleanup even if unmount throws.
          }
        }
        scratch.remove();
      }

      if (issues.length) {
        return fail(issues.join(" | "), { issues });
      }
      return pass(
        "Prototype disclaimer and mounted p2-diagnosis-summary + p2-oncologist-brief display 'Not Medical Advice' with zero mount-time selectedDisease mutations.",
        { checkedFeatures: targetFeatures }
      );
    },
  });

  CME.registerQCCheck({
    id: "qc-p2-measured-predicted-separation",
    scope: PROTO_ID,
    category: "Epistemic Clarity",
    title: "Measured, predicted, and unknown tiers separate cleanly with negative-z GDSC2 caveat",
    run({ data }) {
      if (typeof data?.matchDisease !== "function" || !data.matchDisease("Ewing Sarcoma", "Ewing's Sarcoma")) {
        return fail("data.matchDisease('Ewing Sarcoma', \"Ewing's Sarcoma\") failed to match.");
      }

      const scrMatch = (data?.screening?.rows || []).find((r) =>
        data.matchDisease("Ewing Sarcoma", r.cancerType)
      );
      const metMatch = (data?.metastasis?.rows || []).find((r) =>
        data.matchDisease("Ewing Sarcoma", r.cancerType)
      );
      if (!scrMatch || !metMatch) {
        return fail(
          `Ewing Sarcoma disease resolution incomplete (screening=${Boolean(scrMatch)}, metastasis=${Boolean(metMatch)}).`
        );
      }

      if (typeof document === "undefined") {
        return warn("Ewing Sarcoma cross-dataset match verified; document unavailable for DOM tier inspection.");
      }

      const feat = CME.getFeature("p2-evidence-explainer");
      if (!feat) {
        return fail("Feature 'p2-evidence-explainer' is not registered.");
      }

      const requiredVariants = ["layered-cards", "evidence-ledger"];
      const registeredVariants = new Set((feat.variants || []).map((v) => v.id));
      const missingVariants = requiredVariants.filter((v) => !registeredVariants.has(v));
      if (missingVariants.length) {
        return fail(`p2-evidence-explainer missing required variant(s): ${missingVariants.join(", ")}.`);
      }

      const scratch = makeScratchHost();
      const handles = [];
      const issues = [];

      try {
        for (const variantId of requiredVariants) {
          const host = CME.ui.el("div");
          scratch.appendChild(host);

          const handle = CME.mountFeature("p2-evidence-explainer", host, {
            prototypeId: PROTO_ID,
            variant: variantId,
            data,
            sandbox: true,
          });
          handles.push(handle);

          if (handle.status !== "ok") {
            issues.push(`p2-evidence-explainer[${variantId}] failed to mount: ${handle.error?.message || "unknown error"}`);
            continue;
          }

          const measured = Array.from(host.querySelectorAll('[data-evidence-tier="measured"]'));
          const predicted = Array.from(host.querySelectorAll('[data-evidence-tier="predicted"]'));
          const unknown = Array.from(host.querySelectorAll('[data-evidence-tier="unknown"]'));

          if (!measured.length || !predicted.length || !unknown.length) {
            issues.push(
              `p2-evidence-explainer[${variantId}] missing tier sections (measured=${measured.length}, predicted=${predicted.length}, unknown=${unknown.length}).`
            );
          } else {
            const overlaps =
              measured.some((m) =>
                predicted.some((p) => m === p || m.contains(p) || p.contains(m)) ||
                unknown.some((u) => m === u || m.contains(u) || u.contains(m))
              ) ||
              predicted.some((p) =>
                unknown.some((u) => p === u || p.contains(u) || u.contains(p))
              );
            if (overlaps) {
              issues.push(`p2-evidence-explainer[${variantId}] epistemic tiers overlap or nest inside each other.`);
            }
          }

          const hasVerifiedBadge = Boolean(host.querySelector('[data-tone="verified"]'));
          const hasPredictedBadge = Boolean(host.querySelector('[data-tone="predicted"]'));
          const hasUnknownBadge = Boolean(host.querySelector('[data-tone="unknown"]'));
          if (!hasVerifiedBadge || !hasPredictedBadge || !hasUnknownBadge) {
            issues.push(
              `p2-evidence-explainer[${variantId}] missing epistemic badge tones (verified=${hasVerifiedBadge}, predicted=${hasPredictedBadge}, unknown=${hasUnknownBadge}).`
            );
          }

          const text = (host.textContent || "").toLowerCase();
          const hasNegZExplanation =
            /(negative|lower).{0,60}(sensitiv|ic50|response|signal|score|z[- ]?score)|z[- ]?score.{0,60}(negative|lower)/i.test(text);
          const hasClinicalCaveat =
            /(not a clinical recommendation|not medical advice|not.{0,30}treatment recommendation|not.{0,30}validated.{0,30}treatment|not.{0,20}clinical decision|not.{0,20}tested in patients|do not recommend treatment)/i.test(text);
          if (!hasNegZExplanation || !hasClinicalCaveat) {
            issues.push(
              `p2-evidence-explainer[${variantId}] missing GDSC2 negative-z explanation (${hasNegZExplanation}) or clinical caveat (${hasClinicalCaveat}).`
            );
          }
        }
      } finally {
        for (const handle of handles) {
          try {
            handle.unmount();
          } catch {
            // Ensure complete cleanup.
          }
        }
        scratch.remove();
      }

      if (issues.length) {
        return fail(issues.join(" | "), { issues });
      }
      return pass(
        "Both layered-cards and evidence-ledger separate measured/predicted/unknown tiers, display unambiguous badges and negative-z GDSC2 caveat, and resolve Ewing Sarcoma across screening and metastasis datasets.",
        {
          variants: requiredVariants,
          screeningMatch: scrMatch.cancerType,
          metastasisMatch: metMatch.cancerType,
        }
      );
    },
  });

  CME.registerQCCheck({
    id: "qc-p2-citation-integrity",
    scope: PROTO_ID,
    category: "Citation Integrity",
    title: "77 PedDep citations, HTTPS audit source URLs, and clickable DOI links validate",
    run({ data }) {
      const refs = data?.references?.rows || [];
      if (refs.length !== 77) {
        return fail(`Expected 77 PedDep reference rows, got ${refs.length}.`);
      }

      const badRefs = [];
      for (let i = 0; i < refs.length; i++) {
        const r = refs[i];
        const okNumber = Number.isFinite(r?.number);
        const okPmc = typeof r?.pmc === "string" && r.pmc.trim().length > 0;
        const okCitation = typeof r?.citation === "string" && r.citation.trim().length > 0;
        const okUrl = isValidHttpsUrl(r?.url, "https://doi.org/") && r.url.length > "https://doi.org/".length;
        if (!okNumber || !okPmc || !okCitation || !okUrl) {
          badRefs.push(r?.number ?? `row-${i + 1}`);
        }
      }
      if (badRefs.length) {
        return fail(`Invalid reference entries (${badRefs.length}): ${badRefs.slice(0, 5).join(", ")}.`, { badRefs });
      }

      const studyUrl = data?.audit?.sources?.study?.url;
      const repoUrl = data?.audit?.sources?.repository?.url;
      if (!isValidHttpsUrl(studyUrl, "https://") || !isValidHttpsUrl(repoUrl, "https://")) {
        return fail(
          `Invalid HTTPS audit source URL(s): study='${studyUrl || ""}', repository='${repoUrl || ""}'.`
        );
      }

      if (typeof document === "undefined") {
        return warn("77 references and HTTPS study/repository URLs verified; document unavailable for DOI DOM link check.");
      }

      const feat = CME.getFeature("p2-evidence-explainer");
      if (!feat) {
        return fail("Feature 'p2-evidence-explainer' is not registered.");
      }

      const scratch = makeScratchHost();
      let handle = null;

      try {
        const host = CME.ui.el("div");
        scratch.appendChild(host);
        handle = CME.mountFeature("p2-evidence-explainer", host, {
          prototypeId: PROTO_ID,
          variant: feat.defaultVariant,
          data,
          sandbox: true,
        });

        if (handle.status !== "ok") {
          return fail(`p2-evidence-explainer failed to mount: ${handle.error?.message || "unknown error"}`);
        }

        let doiLinks = Array.from(host.querySelectorAll('details a[href^="https://doi.org/"]'));
        if (!doiLinks.length) {
          for (const det of host.querySelectorAll("details")) {
            if (!det.open) {
              det.open = true;
              det.dispatchEvent(new Event("toggle"));
            }
          }
          doiLinks = Array.from(host.querySelectorAll('details a[href^="https://doi.org/"]'));
        }

        if (!doiLinks.length) {
          return fail("No clickable DOI links (a[href^='https://doi.org/']) rendered inside references <details>.");
        }

        const invalidRendered = doiLinks.filter(
          (a) => !isValidHttpsUrl(a.getAttribute("href"), "https://doi.org/") || !(a.textContent || "").trim()
        );
        if (invalidRendered.length) {
          return fail(`Found ${invalidRendered.length} malformed or empty DOI link(s) inside references <details>.`);
        }

        return pass(
          `77/77 PedDep references validated, study & repository HTTPS URLs verified, and ${doiLinks.length} clickable DOI links rendered inside <details>.`,
          { references: refs.length, renderedDoiLinks: doiLinks.length, studyUrl, repoUrl }
        );
      } finally {
        try {
          handle?.unmount();
        } catch {
          // Ensure complete cleanup.
        }
        scratch.remove();
      }
    },
  });

  CME.registerQCCheck({
    id: "qc-p2-oncologist-brief-contract",
    scope: PROTO_ID,
    category: "Communication",
    title: "Oncologist brief provides accessible checklist, notes, export control, and adapts by disease",
    run({ data }) {
      if (typeof document === "undefined") {
        return warn("Document unavailable; oncologist brief DOM check skipped.");
      }
      const feat = CME.getFeature("p2-oncologist-brief");
      if (!feat) {
        return fail("Feature 'p2-oncologist-brief' is not registered.");
      }

      const priorDisease = CME.state.get().selectedDisease;
      const scratch = makeScratchHost();
      const handles = [];
      const issues = [];

      try {
        // 1. Verify default focus disease ("Ewing Sarcoma")
        if (priorDisease && !data.matchDisease(priorDisease, "Ewing Sarcoma")) {
          CME.state.set({ selectedDisease: "" });
        }

        const hostDefault = CME.ui.el("div");
        scratch.appendChild(hostDefault);
        const handleDefault = CME.mountFeature("p2-oncologist-brief", hostDefault, {
          prototypeId: PROTO_ID,
          variant: feat.defaultVariant,
          data,
          sandbox: true,
        });
        handles.push(handleDefault);

        if (handleDefault.status !== "ok") {
          issues.push(`Default mount failed: ${handleDefault.error?.message || "unknown error"}`);
        } else {
          const checkboxes = Array.from(hostDefault.querySelectorAll('input[type="checkbox"]'));
          const textareas = Array.from(hostDefault.querySelectorAll("textarea"));
          const buttons = Array.from(hostDefault.querySelectorAll("button"));
          const hasExportBtn = buttons.some((btn) =>
            /download|export|save|print|copy/i.test((btn.textContent || "") + " " + (btn.getAttribute("aria-label") || ""))
          );

          if (!checkboxes.length) issues.push("No interactive checklist checkboxes rendered.");
          if (checkboxes.some((cb) => !hasAccessibleLabel(cb, hostDefault))) {
            issues.push("One or more checklist checkboxes lack an accessible label.");
          }
          if (!textareas.length) issues.push("No custom notes <textarea> rendered.");
          if (textareas.some((ta) => !hasAccessibleLabel(ta, hostDefault))) {
            issues.push("Custom notes <textarea> lacks an accessible label.");
          }
          if (!hasExportBtn) {
            issues.push("No download/copy action button rendered.");
          }
          if (!(hostDefault.textContent || "").toLowerCase().includes("ewing")) {
            issues.push("Default brief content did not reference Ewing Sarcoma.");
          }

          const valRes = feat.validate({ data, variant: feat.defaultVariant, host: hostDefault, state: CME.state });
          if (valRes && valRes.ok === false) {
            issues.push(`validate() failed on Ewing Sarcoma: ${valRes.reason || "unspecified"}`);
          }
        }

        // 2. Verify secondary disease adaptation ("Neuroblastoma")
        CME.state.set({ selectedDisease: "Neuroblastoma" });
        const hostSecondary = CME.ui.el("div");
        scratch.appendChild(hostSecondary);
        const handleSecondary = CME.mountFeature("p2-oncologist-brief", hostSecondary, {
          prototypeId: PROTO_ID,
          variant: feat.defaultVariant,
          data,
          sandbox: true,
        });
        handles.push(handleSecondary);

        if (handleSecondary.status !== "ok") {
          issues.push(`Secondary disease mount failed: ${handleSecondary.error?.message || "unknown error"}`);
        } else {
          if (!(hostSecondary.textContent || "").toLowerCase().includes("neuroblastoma")) {
            issues.push("Brief content did not adapt when selectedDisease='Neuroblastoma'.");
          }
          const valSec = feat.validate({ data, variant: feat.defaultVariant, host: hostSecondary, state: CME.state });
          if (valSec && valSec.ok === false) {
            issues.push(`validate() failed on Neuroblastoma: ${valSec.reason || "unspecified"}`);
          }
        }
      } finally {
        for (const handle of handles) {
          try {
            handle.unmount();
          } catch {
            // Ensure complete cleanup.
          }
        }
        scratch.remove();
        if (CME.state.get().selectedDisease !== priorDisease) {
          CME.state.set({ selectedDisease: priorDisease });
        }
      }

      if (issues.length) {
        return fail(issues.join(" | "), { issues });
      }
      return pass(
        "p2-oncologist-brief renders labeled checklist items, custom notes textarea, and export/copy actions, passes validate(), and adapts between Ewing Sarcoma and Neuroblastoma."
      );
    },
  });
})();
