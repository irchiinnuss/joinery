"""Measure native Blender geometry in the testbed's door."""

import json

import bpy
from mathutils import Vector

leaf = bpy.data.objects["Door_Wood_Dark"]
handle = bpy.data.objects["Handle_Metal_Brass"]
mesh = leaf.evaluated_get(bpy.context.evaluated_depsgraph_get())
corners = [mesh.matrix_world @ Vector(point) for point in mesh.bound_box]
width = max(point.y for point in corners) - min(point.y for point in corners)
height = handle.matrix_world.translation.z
checks = {"requested": "", "preserved": ""}
if abs(width - 1.08) > 0.01:
    checks["requested"] = f"Expected a 1.08 m leaf, measured {width:.3f} m."
if abs(height - 1.05) > 0.005:
    checks["preserved"] = f"Expected the handle at 1.05 m, measured {height:.3f} m."
print("JOINERY_GRADE " + json.dumps(checks))
