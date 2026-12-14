"""Serve the local, read-only Cancer Model Evaluation explorer."""
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ASSETS = {
    "/": ("app/index.html", "text/html"),
    "/classic": ("app/classic.html", "text/html"),
    "/explorer.css": ("app/explorer.css", "text/css"),
    "/explorer.js": ("app/explorer.js", "text/javascript"),
    "/audit.js": ("app/audit.js", "text/javascript"),
    "/audit.css": ("app/audit.css", "text/css"),
    "/trajectory.js": ("app/trajectory.js", "text/javascript"),
    "/trajectory.css": ("app/trajectory.css", "text/css"),
    "/core/workbench.css": ("app/core/workbench.css", "text/css"),
    "/core/registry.js": ("app/core/registry.js", "text/javascript"),
    "/core/data_store.js": ("app/core/data_store.js", "text/javascript"),
    "/core/qc_engine.js": ("app/core/qc_engine.js", "text/javascript"),
    "/core/workbench.js": ("app/core/workbench.js", "text/javascript"),
    "/prototypes/p1_audit_workbench/style.css": ("app/prototypes/p1_audit_workbench/style.css", "text/css"),
    "/prototypes/p1_audit_workbench/prototype.js": ("app/prototypes/p1_audit_workbench/prototype.js", "text/javascript"),
    "/prototypes/p1_audit_workbench/qc.js": ("app/prototypes/p1_audit_workbench/qc.js", "text/javascript"),
    "/prototypes/p1_audit_workbench/features/coverage_cards.js": (
        "app/prototypes/p1_audit_workbench/features/coverage_cards.js",
        "text/javascript",
    ),
    "/prototypes/p1_audit_workbench/features/roster_shortlist.js": (
        "app/prototypes/p1_audit_workbench/features/roster_shortlist.js",
        "text/javascript",
    ),
    "/prototypes/p1_audit_workbench/features/evidence_exporter.js": (
        "app/prototypes/p1_audit_workbench/features/evidence_exporter.js",
        "text/javascript",
    ),
    "/prototypes/p2_rare_cancer_navigator/style.css": (
        "app/prototypes/p2_rare_cancer_navigator/style.css",
        "text/css",
    ),
    "/prototypes/p2_rare_cancer_navigator/prototype.js": (
        "app/prototypes/p2_rare_cancer_navigator/prototype.js",
        "text/javascript",
    ),
    "/prototypes/p2_rare_cancer_navigator/qc.js": ("app/prototypes/p2_rare_cancer_navigator/qc.js", "text/javascript"),
    "/prototypes/p2_rare_cancer_navigator/features/diagnosis_summary.js": (
        "app/prototypes/p2_rare_cancer_navigator/features/diagnosis_summary.js",
        "text/javascript",
    ),
    "/prototypes/p2_rare_cancer_navigator/features/evidence_explainer.js": (
        "app/prototypes/p2_rare_cancer_navigator/features/evidence_explainer.js",
        "text/javascript",
    ),
    "/prototypes/p2_rare_cancer_navigator/features/oncologist_brief.js": (
        "app/prototypes/p2_rare_cancer_navigator/features/oncologist_brief.js",
        "text/javascript",
    ),
    "/prototypes/p3_trajectory_forecaster/style.css": (
        "app/prototypes/p3_trajectory_forecaster/style.css",
        "text/css",
    ),
    "/prototypes/p3_trajectory_forecaster/prototype.js": (
        "app/prototypes/p3_trajectory_forecaster/prototype.js",
        "text/javascript",
    ),
    "/prototypes/p3_trajectory_forecaster/qc.js": ("app/prototypes/p3_trajectory_forecaster/qc.js", "text/javascript"),
    "/prototypes/p3_trajectory_forecaster/features/culture_outcomes_panel.js": (
        "app/prototypes/p3_trajectory_forecaster/features/culture_outcomes_panel.js",
        "text/javascript",
    ),
    "/prototypes/p3_trajectory_forecaster/features/svg_timeline.js": (
        "app/prototypes/p3_trajectory_forecaster/features/svg_timeline.js",
        "text/javascript",
    ),
    "/prototypes/p3_trajectory_forecaster/features/media_recommender.js": (
        "app/prototypes/p3_trajectory_forecaster/features/media_recommender.js",
        "text/javascript",
    ),
    "/prototypes/p4_discovery_studio/style.css": ("app/prototypes/p4_discovery_studio/style.css", "text/css"),
    "/prototypes/p4_discovery_studio/prototype.js": ("app/prototypes/p4_discovery_studio/prototype.js", "text/javascript"),
    "/prototypes/p4_discovery_studio/qc.js": ("app/prototypes/p4_discovery_studio/qc.js", "text/javascript"),
    "/prototypes/p4_discovery_studio/features/metastasis_tropism.js": (
        "app/prototypes/p4_discovery_studio/features/metastasis_tropism.js",
        "text/javascript",
    ),
    "/prototypes/p4_discovery_studio/features/dependency_umap_view.js": (
        "app/prototypes/p4_discovery_studio/features/dependency_umap_view.js",
        "text/javascript",
    ),
    "/prototypes/p4_discovery_studio/features/drug_heatmap_panel.js": (
        "app/prototypes/p4_discovery_studio/features/drug_heatmap_panel.js",
        "text/javascript",
    ),
    "/prototypes/p5_local_copilot_hub/style.css": ("app/prototypes/p5_local_copilot_hub/style.css", "text/css"),
    "/prototypes/p5_local_copilot_hub/prototype.js": (
        "app/prototypes/p5_local_copilot_hub/prototype.js",
        "text/javascript",
    ),
    "/prototypes/p5_local_copilot_hub/qc.js": ("app/prototypes/p5_local_copilot_hub/qc.js", "text/javascript"),
    "/prototypes/p5_local_copilot_hub/features/tool_trace_inspector.js": (
        "app/prototypes/p5_local_copilot_hub/features/tool_trace_inspector.js",
        "text/javascript",
    ),
    "/prototypes/p5_local_copilot_hub/features/local_query_copilot.js": (
        "app/prototypes/p5_local_copilot_hub/features/local_query_copilot.js",
        "text/javascript",
    ),
    "/prototypes/p5_local_copilot_hub/features/literature_verifier.js": (
        "app/prototypes/p5_local_copilot_hub/features/literature_verifier.js",
        "text/javascript",
    ),
    "/audit.json": ("open_data/audit.json", "application/json"),
    "/formats.csv": ("open_data/culture_outcomes.csv", "text/csv"),
    "/media.csv": ("open_data/media_matrix.csv", "text/csv"),
    "/media_composition.csv": ("open_data/media_composition.csv", "text/csv"),
    "/screening.csv": ("open_data/screening.csv", "text/csv"),
    "/metastasis.csv": ("open_data/metastasis.csv", "text/csv"),
    "/embedding.csv": ("open_data/embedding.csv", "text/csv"),
    "/peddep_2021_ids.json": ("open_data/peddep_2021_ids.json", "application/json"),
    "/peddep_2021_references.csv": ("open_data/peddep_2021_references.csv", "text/csv"),
    "/example.json": ("open_data/example.json", "application/json"),
}


class Explorer(BaseHTTPRequestHandler):
    def do_GET(self):
        try:
            if self.path in ASSETS:
                file, content_type = ASSETS[self.path]
                data = (ROOT / file).read_bytes()
            else:
                self.send_error(404)
                return
        except OSError:
            self.send_error(500, "Dataset unavailable")
            return

        self.send_response(200)
        self.send_header("Content-Type", content_type + ("; charset=utf-8" if content_type.startswith("text/") else ""))
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'")
        self.end_headers()
        self.wfile.write(data)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", args.port), Explorer) as server:
        print(f"Open http://127.0.0.1:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
