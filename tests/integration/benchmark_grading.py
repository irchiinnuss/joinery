"""Check the native door and mug benchmarks with Blender and stock Godot."""

from pathlib import Path
from tempfile import TemporaryDirectory

from joinery import benchmark, benchmark_grade, locking
from joinery.runner import SandboxRunner

DOOR = """
import bpy
door = bpy.data.objects["Door_Wood_Dark"]
for vertex in door.data.vertices:
    vertex.co.y *= 1.2
bpy.ops.wm.save_as_mainfile(filepath=bpy.data.filepath)
"""
MUG = """
import bpy
bpy.ops.mesh.primitive_torus_add(major_radius=0.06, minor_radius=0.01, location=(0, 0, 0.01))
bpy.context.object.name = "Mug"
bpy.ops.wm.save_as_mainfile(filepath="/work/art/props/mug.blend")
bpy.ops.export_scene.gltf(filepath="/work/art/props/mug.glb")
"""


def main() -> None:
    tool = SandboxRunner()
    assert tool.available(), "The Blender worker is required."
    suite = benchmark.load()
    cases = {case.id: case for case in suite.cases}
    with TemporaryDirectory(prefix="joinery-benchmark-native-") as temporary:
        directory = Path(temporary)
        door = benchmark.prepare(suite, cases["model-edit"], directory)
        rejected = benchmark_grade.grade(door, "model-edit")
        assert rejected["status"] == "fail" and "leaf" in rejected["detail"], rejected
        command = [
            "blender",
            "-b",
            "--disable-autoexec",
            "art/props/door.blend",
            "--python-exit-code",
            "1",
            "--python-expr",
        ]
        result = tool.run([*command, DOOR], door)
        assert result.ok, result.output
        passed = benchmark_grade.grade(door, "model-edit")
        assert passed["status"] == "pass", passed
        move_handle = (
            'import bpy; bpy.data.objects["Handle_Metal_Brass"].location.z += 0.1; '
            "bpy.ops.wm.save_as_mainfile(filepath=bpy.data.filepath)"
        )
        result = tool.run([*command, move_handle], door)
        assert result.ok, result.output
        rejected = benchmark_grade.grade(door, "model-edit")
        assert rejected["status"] == "fail" and "handle" in rejected["detail"], rejected

        kitchen = benchmark.prepare(suite, cases["make-and-place"], directory)
        (kitchen / "recipes/mug.py").write_text(MUG)
        result = tool.run(
            [
                "blender",
                "-b",
                "--factory-startup",
                "--python-exit-code",
                "1",
                "--python-expr",
                "import bpy; bpy.ops.object.select_all(action='SELECT'); bpy.ops.object.delete()\n"
                + MUG,
            ],
            kitchen,
        )
        assert result.ok, result.output
        (kitchen / "recipes/mug.toml").write_text(
            'tool = "blender"\nscript = "recipes/mug.py"\n'
            'outputs = ["art/props/mug.blend", "art/props/mug.glb"]\n'
        )
        lock, problems = locking.record_lock(kitchen)
        assert not problems, problems
        (kitchen / "joinery.lock").write_text(lock)
        scene = kitchen / "game/kitchen.tscn"
        content = scene.read_text().replace(
            "[sub_resource",
            '[ext_resource type="PackedScene" path="res://art/props/mug.glb" id="1"]\n\n[sub_resource',
            1,
        )
        content += '\n[node name="Mug" parent="." instance=ExtResource("1")]\n'
        scene.write_text(content + "position = Vector3(1.5, 1.0, -1)\n")
        rejected = benchmark_grade.grade(kitchen, "make-and-place")
        assert rejected["status"] == "fail" and "tabletop" in rejected["detail"], (
            rejected
        )
        scene.write_text(content + "position = Vector3(1.5, 0.8, -1)\n")
        passed = benchmark_grade.grade(kitchen, "make-and-place")
        assert passed["status"] == "pass", passed
    print("Benchmark grading: door width, handle height and mug placement passed.")


if __name__ == "__main__":
    main()
