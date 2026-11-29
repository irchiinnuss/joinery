"""Export a real game, run it in Chromium and catch a broken build."""

from pathlib import Path
from tempfile import TemporaryDirectory

from joinery import share_build, share_web


def main() -> None:
    with TemporaryDirectory(prefix="joinery-web-smoke-") as temporary:
        root = Path(temporary)
        project = root / "game"
        project.mkdir()
        (project / "project.godot").write_text(
            'config_version=5\n[application]\nconfig/name="Web smoke fixture"\n'
            'run/main_scene="res://main.tscn"\n'
            '[rendering]\nrenderer/rendering_method="gl_compatibility"\n'
        )
        (project / "main.tscn").write_text(
            '[gd_scene format=3]\n[ext_resource type="Script" path="res://main.gd" id="1"]\n'
            '[node name="Game" type="Node2D"]\nscript = ExtResource("1")\n'
            '[node name="Ready" type="Label" parent="."]\ntext = "Ready to play"\n'
        )
        script = project / "main.gd"
        script.write_text("extends Node2D\n")
        web = share_build.build(project, ["web"], play=False)["targets"]["web"]
        assert web["ok"] and web["boot"]["ok"] is True, web

        # Unpack exactly what Share gives players. Break only the runtime payload.
        exported = root / "export"
        exported.mkdir()
        share_build._extract(project / web["zip"], exported)
        next(exported.glob("*.wasm")).write_bytes(b"broken WebAssembly")
        result = share_web.check(exported)
        assert result["ran"] and result["ok"] is False, result

        # Fail from Godot's input callback to confirm the browser key reaches the game.
        script.write_text(
            "extends Node2D\n\n"
            "func _input(event: InputEvent) -> void:\n"
            "\tif event is InputEventKey and event.pressed:\n"
            '\t\tpush_error("Web smoke input arrived in Godot")\n'
        )
        web = share_build.build(project, ["web"], play=False)["targets"]["web"]
        assert web["ok"] and web["boot"]["ok"] is False, web
        assert "Web smoke input arrived in Godot" in web["boot"]["detail"], web
    print(
        "Web smoke: real export passed, broken WebAssembly and game input error caught."
    )


if __name__ == "__main__":
    main()
