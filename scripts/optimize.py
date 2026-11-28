"""Run with: blender -b -t 2 --python scripts/optimize.py -- input.obj output.glb"""
import sys
from pathlib import Path

import bpy

source, destination = map(Path, sys.argv[sys.argv.index("--") + 1:])
bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete(use_global=False)
bpy.ops.wm.obj_import(filepath=str(source.resolve()), forward_axis="NEGATIVE_Z", up_axis="Y")
for part in bpy.context.scene.objects:
    if part.type != "MESH":
        continue
    name = part.name.rstrip("0123456789-")
    ratio = {
        "head": 0.56, "body": 0.17, "ear": 0.24, "inner_ear": 0.05,
        "arm": 0.08, "foot": 0.09, "hoof": 0.055, "tail": 0.32,
        "snout": 0.10, "eye": 0.045, "nostril": 0.025,
        "shine": 0.015, "blush": 0.05, "smile": 0.7,
    }.get(name, 1)
    bpy.context.view_layer.objects.active = part
    modifier = part.modifiers.new("Preserve silhouette", "DECIMATE")
    modifier.ratio = ratio
    bpy.ops.object.modifier_apply(modifier=modifier.name)
    for face in part.data.polygons:
        face.use_smooth = True

for material in bpy.context.scene.objects:
    material.select_set(True)
bpy.ops.export_scene.gltf(
    filepath=str(destination.resolve()), export_format="GLB",
    export_yup=True, export_texcoords=False, export_normals=True, export_animations=False,
)
