"""Build compact, CC BY 4.0 HuBMAP HRA 3D organ meshes for offline CME viewing.

Fetches the Visible Human Male (VH_Male) and Allen Brain 3D reference organs
from the HuBMAP Human Reference Atlas CDN (CC BY 4.0), keeps outer anatomical
surfaces where nested internal structures exist, decimates them cleanly for
zero-dependency HTML5 canvas rendering, aligns them around a shared origin in
millimeters, and writes `open_data/hra_organs_3d.json`.
"""

from __future__ import annotations

import io
import json
import urllib.request
from pathlib import Path
from typing import Callable

import fast_simplification
import numpy as np
import trimesh

ROOT = Path(__file__).resolve().parents[1]
OUTPUT_PATH = ROOT / "open_data" / "hra_organs_3d.json"

SOURCE_URLS = {
    "brain": "https://cdn.humanatlas.io/digital-objects/ref-organ/brain-male/latest/assets/3d-allen-m-brain.glb",
    "lung": "https://cdn.humanatlas.io/digital-objects/ref-organ/lung-male/latest/assets/3d-vh-m-lung.glb",
    "liver": "https://cdn.humanatlas.io/digital-objects/ref-organ/liver-male/latest/assets/3d-vh-m-liver.glb",
    "kidney_l": "https://cdn.humanatlas.io/digital-objects/ref-organ/kidney-male-left/latest/assets/3d-vh-m-kidney-l.glb",
    "kidney_r": "https://cdn.humanatlas.io/digital-objects/ref-organ/kidney-male-right/latest/assets/3d-vh-m-kidney-r.glb",
    "bone": "https://cdn.humanatlas.io/digital-objects/ref-organ/pelvis-male/latest/assets/3d-vh-m-pelvis.glb",
    "body": "https://cdn.humanatlas.io/digital-objects/ref-organ/skin-male/latest/assets/3d-vh-m-skin.glb",
}


def fetch_glb(url: str) -> bytes:
    """Download a GLB asset with a descriptive user agent."""
    req = urllib.request.Request(url, headers={"User-Agent": "cme-hra-builder/1.0"})
    with urllib.request.urlopen(req, timeout=45) as resp:
        return resp.read()


def extract_meshes(
    glb_bytes: bytes,
    predicate: Callable[[str], bool] | None = None,
) -> trimesh.Trimesh:
    """Load a GLB, apply scene graph transforms, filter submeshes, and concatenate."""
    scene = trimesh.load(io.BytesIO(glb_bytes), file_type="glb")
    if isinstance(scene, trimesh.Trimesh):
        return scene.copy()

    parts: list[trimesh.Trimesh] = []
    for node_name in scene.graph.nodes_geometry:
        transform, geom_name = scene.graph[node_name]
        if predicate and not predicate(geom_name):
            continue
        geom = scene.geometry.get(geom_name)
        if geom is None or not len(geom.faces):
            continue
        part = geom.copy()
        part.apply_transform(transform)
        parts.append(part)

    if not parts:
        raise ValueError("No geometry submeshes matched filter predicate.")
    return trimesh.util.concatenate(parts)


def simplify_mesh(mesh: trimesh.Trimesh, target_faces: int) -> trimesh.Trimesh:
    """Decimate a mesh cleanly and repair vertex normals/winding."""
    clean = trimesh.Trimesh(
        vertices=np.asarray(mesh.vertices, dtype=np.float64),
        faces=np.asarray(mesh.faces, dtype=np.int64),
        process=True,
    )
    if len(clean.faces) > target_faces:
        v_dec, f_dec = fast_simplification.simplify(
            clean.vertices.astype(np.float32),
            clean.faces,
            target_count=target_faces,
        )
        clean = trimesh.Trimesh(vertices=v_dec, faces=f_dec, process=True)
    clean.remove_unreferenced_vertices()
    trimesh.repair.fix_winding(clean)
    trimesh.repair.fix_normals(clean)
    return clean


def crop_upper_body(mesh: trimesh.Trimesh) -> trimesh.Trimesh:
    """Crop full-body skin mesh to upper torso + head/pelvis silhouette in meters."""
    centers = mesh.triangles_center
    mask = (centers[:, 1] >= -0.15) & (np.abs(centers[:, 0]) <= 0.27)
    kept_faces = mesh.faces[mask]
    cropped = trimesh.Trimesh(vertices=mesh.vertices, faces=kept_faces, process=True)
    cropped.remove_unreferenced_vertices()

    n_faces = len(cropped.faces)
    if n_faces:
        adj: list[list[int]] = [[] for _ in range(n_faces)]
        for a, b in cropped.face_adjacency:
            adj[int(a)].append(int(b))
            adj[int(b)].append(int(a))
        visited = np.zeros(n_faces, dtype=bool)
        largest: list[int] = []
        for start in range(n_faces):
            if visited[start]:
                continue
            comp = [start]
            visited[start] = True
            idx = 0
            while idx < len(comp):
                cur = comp[idx]
                idx += 1
                for nxt in adj[cur]:
                    if not visited[nxt]:
                        visited[nxt] = True
                        comp.append(nxt)
            if len(comp) > len(largest):
                largest = comp
        if largest and len(largest) < n_faces:
            cropped = trimesh.Trimesh(
                vertices=cropped.vertices,
                faces=cropped.faces[largest],
                process=True,
            )
            cropped.remove_unreferenced_vertices()
    return cropped


def quantize_mesh(mesh: trimesh.Trimesh, center_m: np.ndarray) -> dict:
    """Center coordinates around `center_m`, quantize to integer mm, prune degenerates."""
    verts_mm = np.rint((mesh.vertices - center_m) * 1000.0).astype(int)
    faces_raw = np.asarray(mesh.faces, dtype=int)
    non_col = (
        (faces_raw[:, 0] != faces_raw[:, 1])
        & (faces_raw[:, 1] != faces_raw[:, 2])
        & (faces_raw[:, 2] != faces_raw[:, 0])
    )
    faces_non_col = faces_raw[non_col]
    v_f = verts_mm[faces_non_col].astype(np.float64)
    areas2 = np.linalg.norm(np.cross(v_f[:, 1] - v_f[:, 0], v_f[:, 2] - v_f[:, 0]), axis=1)
    faces_clean = faces_non_col[areas2 > 0.5]
    # Remove any vertices left unreferenced after degenerate pruning.
    used, inverse = np.unique(faces_clean, return_inverse=True)
    verts_used = verts_mm[used]
    centroid = np.rint(verts_used.mean(axis=0)).astype(int).tolist() if len(verts_used) else [0, 0, 0]
    return {
        "centroid": centroid,
        "v": verts_used.reshape(-1).tolist(),
        "f": inverse.reshape(-1).tolist(),
    }


def build_bundle() -> dict:
    """Download, filter, decimate, align, and package the 5 MetMap organs + reference body."""
    raw_meshes: dict[str, trimesh.Trimesh] = {}

    raw_meshes["brain"] = simplify_mesh(
        extract_meshes(
            fetch_glb(SOURCE_URLS["brain"]),
            lambda name: any(
                tok in name.lower()
                for tok in (
                    "gyrus",
                    "lobule",
                    "cortex",
                    "pole",
                    "precuneus",
                    "cuneus",
                    "operculum",
                    "insula",
                    "cerebellum",
                    "pons",
                    "medulla",
                    "midbrain",
                    "vermis",
                )
            )
            and "white_matter" not in name.lower(),
        ),
        target_faces=900,
    )

    raw_meshes["lung"] = simplify_mesh(
        extract_meshes(
            fetch_glb(SOURCE_URLS["lung"]),
            lambda name: "bronchopulmonary_segment" in name.lower() or name == "VH_M_right_posterior_basal",
        ),
        target_faces=850,
    )

    raw_meshes["liver"] = simplify_mesh(
        extract_meshes(
            fetch_glb(SOURCE_URLS["liver"]),
            lambda name: "liver_capsule" in name.lower(),
        ),
        target_faces=650,
    )

    kidney_l = extract_meshes(
        fetch_glb(SOURCE_URLS["kidney_l"]),
        lambda name: "kidney_capsule" in name.lower(),
    )
    kidney_r = extract_meshes(
        fetch_glb(SOURCE_URLS["kidney_r"]),
        lambda name: "kidney_capsule" in name.lower(),
    )
    raw_meshes["kidney"] = simplify_mesh(trimesh.util.concatenate([kidney_l, kidney_r]), target_faces=650)

    raw_meshes["bone"] = simplify_mesh(
        extract_meshes(
            fetch_glb(SOURCE_URLS["bone"]),
            lambda name: "spongy_bone" not in name.lower(),
        ),
        target_faces=850,
    )

    skin_full = extract_meshes(fetch_glb(SOURCE_URLS["body"]))
    raw_meshes["body"] = simplify_mesh(crop_upper_body(skin_full), target_faces=1000)

    all_bounds = np.vstack([m.bounds for m in raw_meshes.values()])
    min_m = all_bounds[0::2].min(axis=0)
    max_m = all_bounds[1::2].max(axis=0)
    center_m = (min_m + max_m) / 2.0

    bounds_mm = {
        "min": np.rint((min_m - center_m) * 1000.0).astype(int).tolist(),
        "max": np.rint((max_m - center_m) * 1000.0).astype(int).tolist(),
    }

    body_q = quantize_mesh(raw_meshes["body"], center_m)

    organ_specs = [
        ("brain", "Brain", "https://purl.humanatlas.io/ref-organ/brain-male"),
        ("lung", "Lung", "https://purl.humanatlas.io/ref-organ/lung-male"),
        ("liver", "Liver", "https://purl.humanatlas.io/ref-organ/liver-male"),
        ("bone", "Bone (Pelvis)", "https://purl.humanatlas.io/ref-organ/pelvis-male"),
        ("kidney", "Kidney (L & R)", "https://purl.humanatlas.io/ref-organ/kidney-male-left"),
    ]

    organs_out = {}
    for key, label, hra_id in organ_specs:
        q = quantize_mesh(raw_meshes[key], center_m)
        organs_out[key] = {
            "label": label,
            "hraId": hra_id,
            **q,
        }

    return {
        "source": "HuBMAP Human Reference Atlas (HRA) 3D Reference Object Library",
        "license": "CC BY 4.0",
        "licenseUrl": "https://creativecommons.org/licenses/by/4.0/",
        "attribution": (
            "HuBMAP Consortium (Visible Human Male & Allen Brain 3D Reference Organs), "
            "decimated for offline interactive visualization."
        ),
        "sourceUrls": SOURCE_URLS,
        "units": "mm",
        "bounds": bounds_mm,
        "body": {
            "label": "Reference upper body",
            **body_q,
        },
        "organs": organs_out,
    }


def main() -> int:
    bundle = build_bundle()
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(json.dumps(bundle, separators=(",", ":")), encoding="utf-8")
    size_kb = OUTPUT_PATH.stat().st_size / 1024.0
    print(f"Wrote {OUTPUT_PATH} ({size_kb:.1f} KB)")
    print("  body:", len(bundle["body"]["v"]) // 3, "verts,", len(bundle["body"]["f"]) // 3, "faces")
    for key, obj in bundle["organs"].items():
        print(f"  {key:7s}: {len(obj['v']) // 3:4d} verts, {len(obj['f']) // 3:4d} faces, centroid={obj['centroid']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
