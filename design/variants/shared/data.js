/* Fake data for the Yard Day prototypes. Nothing here is real project state. */
window.YD = {
  workspace: "Joinery",
  project: { name: "Yard Day", path: "~/games/yard-day", branch: "main", godot: "4.7" },
  projects: [
    { name: "Yard Day", sub: "Co-op lawn mowing", color: "#4cae5f" },
    { name: "Lantern Keep", sub: "Cozy lighthouse sim", color: "#d99a3a" },
    { name: "Testbed", sub: "Engine checks", color: "#7d7f8a" }
  ],
  tools: {
    godot:   { name: "Godot",           glyph: "G",  cls: "g-godot" },
    blender: { name: "Blender",         glyph: "B",  cls: "g-blender" },
    krita:   { name: "Krita",           glyph: "K",  cls: "g-krita" },
    mm:      { name: "Material Maker",  glyph: "M",  cls: "g-mm" },
    sc:      { name: "SuperCollider",   glyph: "SC", cls: "g-sc" },
    surge:   { name: "Surge XT",        glyph: "S",  cls: "g-surge" },
    code:    { name: "GDScript",        glyph: "GD", cls: "g-code" }
  },
  changes: [
    {
      id: "YD-41", status: "pending", chat: "c1", scene: "beehive",
      title: "Beehive model, bee buzz and remade claw hammer",
      summary: "Adds a hanging beehive to the oak in the back yard, a looping bee buzz that fades with distance, and rebuilds the claw hammer with a proper bevelled head and a wrapped grip.",
      ask: "Put a beehive in the oak tree, give it a buzz you can hear when you get close, and the claw hammer looks like a lollipop — remake it.",
      tools: [["blender", 23], ["sc", 6], ["godot", 4]],
      files: [
        ["art/props/beehive.blend", "add", 1, 0],
        ["art/props/beehive.glb", "add", 1, 0],
        ["audio/sfx/bee_buzz.scd", "add", 48, 0],
        ["audio/sfx/bee_buzz.wav", "add", 1, 0],
        ["art/tools/claw_hammer.blend", "mod", 1, 1],
        ["scenes/yard/back_yard.tscn", "mod", 14, 2]
      ],
      checks: [["Art bible", "ok", "palette, scale 0.42 m, pivot at hook"], ["Provenance", "ok", "3 recipes recorded"], ["Lint", "ok", ""], ["Tests", "ok", "38 passed"]],
      time: "4m", author: "Journeyman", agent: "Props"
    },
    {
      id: "YD-40", status: "pending", chat: "c2", scene: "lawn",
      title: "Generated yard ground collision and rolling lawns",
      summary: "Replaces the flat ground plane with gently rolling lawns built from a Geometry Nodes setup, and generates a trimesh collision that follows the slopes so mowers no longer float.",
      ask: "The yard is too flat and the mower floats on the hill. Make the lawns roll a bit and fix collision.",
      tools: [["blender", 31], ["godot", 9]],
      files: [
        ["art/terrain/yard_ground.blend", "mod", 1, 1],
        ["art/terrain/yard_ground.glb", "mod", 1, 1],
        ["scenes/yard/ground.tscn", "mod", 22, 9],
        ["scenes/yard/ground_collision.res", "add", 1, 0]
      ],
      checks: [["Art bible", "ok", "max slope 11°"], ["Provenance", "ok", "geometry nodes recipe"], ["Lint", "ok", ""], ["Tests", "warn", "1 slow: mower_climb 2.1 s"]],
      time: "18m", author: "Journeyman", agent: "Terrain"
    },
    {
      id: "YD-39", status: "pending", chat: "c3", scene: "cig",
      title: "Throw a lit cigarette",
      summary: "The neighbour can flick a lit cigarette onto the lawn. It arcs, bounces once, smoulders with a small ember sprite and sizzle, and scorches the grass if nobody stamps it out within 4 s.",
      ask: "Let the grumpy neighbour throw a lit cigarette onto the lawn that scorches the grass if we don't stamp it out.",
      tools: [["code", 3], ["krita", 8], ["surge", 5], ["godot", 6]],
      files: [
        ["scripts/neighbour/throw_cigarette.gd", "add", 86, 0],
        ["scripts/lawn/scorch.gd", "add", 41, 0],
        ["art/fx/ember.kra", "add", 1, 0],
        ["art/fx/ember.png", "add", 1, 0],
        ["audio/sfx/sizzle.fxp", "add", 1, 0],
        ["audio/sfx/sizzle.wav", "add", 1, 0],
        ["scenes/npc/neighbour.tscn", "mod", 9, 1]
      ],
      checks: [["Art bible", "ok", ""], ["Provenance", "ok", "4 recipes"], ["Lint", "ok", ""], ["Tests", "ok", "41 passed"]],
      time: "32m", author: "Journeyman", agent: "Gameplay"
    },
    {
      id: "YD-38", status: "pending", chat: "c1", scene: "fence",
      title: "Weathered picket fence paint",
      summary: "A Material Maker graph for chipped white paint over grey wood, with an edge-wear mask driven by curvature.",
      ask: "Fence looks brand new. Make the paint chipped and old.",
      tools: [["mm", 12], ["godot", 2]],
      files: [["art/materials/fence_paint.ptex", "add", 1, 0], ["art/materials/fence_paint.tres", "add", 18, 0], ["scenes/yard/fence.tscn", "mod", 2, 2]],
      checks: [["Art bible", "ok", ""], ["Provenance", "ok", ""], ["Lint", "ok", ""], ["Tests", "ok", ""]],
      time: "1h", author: "Journeyman", agent: "Props"
    },
    {
      id: "YD-42", status: "making", chat: "c4", scene: "mower",
      title: "Mower engine idle loop",
      summary: "Two-stroke idle with a little rattle, built as a SuperCollider patch and rendered to a seamless loop.",
      ask: "The mower needs an idle sound — rattly old two-stroke.",
      tools: [["sc", 4]],
      files: [["audio/sfx/mower_idle.scd", "add", 0, 0]],
      checks: [], time: "now", author: "Journeyman", agent: "Audio", progress: 0.46,
      stage: "Rendering loop in SuperCollider"
    }
  ],
  accepted: [
    { id: "YD-37", title: "Grass clipping particles behind the mower", time: "Today 14:12", hash: "9c1e2fa", tools: ["godot", "krita"] },
    { id: "YD-36", title: "Sprinkler arc and splash", time: "Today 11:40", hash: "51b0d77", tools: ["godot", "blender"] },
    { id: "YD-35", title: "Garden gnome with a chipped hat", time: "Yesterday", hash: "e04a9b3", tools: ["blender", "mm"] },
    { id: "YD-34", title: "Two-player split screen camera", time: "Yesterday", hash: "a7720c1", tools: ["code"] },
    { id: "YD-33", title: "Lawn stripes shader", time: "Nov 26", hash: "3fd18e0", tools: ["godot"] }
  ],
  discarded: [
    { id: "YD-32", title: "Rainbow mower skin", time: "Nov 25" }
  ],
  chats: [
    { id: "c1", title: "Back yard props", agent: "Props", status: "waiting", unread: 2, last: "Ready for review: beehive, bee buzz…" },
    { id: "c2", title: "Rolling lawns", agent: "Terrain", status: "waiting", unread: 0, last: "Collision follows the slopes now." },
    { id: "c3", title: "Neighbour mischief", agent: "Gameplay", status: "waiting", unread: 1, last: "Scorch spreads 0.3 m per second." },
    { id: "c4", title: "Mower sounds", agent: "Audio", status: "working", unread: 0, last: "Rendering idle loop…" }
  ],
  assetGroups: [
    { name: "Props", items: [
      { name: "Beehive", kind: "model", tool: "blender", tags: ["back yard", "nature"], status: "pending", swatch: ["#d6a23f", "#7a5420"] },
      { name: "Garden gnome", kind: "model", tool: "blender", tags: ["front yard"], status: "accepted", swatch: ["#c94a3c", "#3c6fb5"] },
      { name: "Picket fence", kind: "model", tool: "blender", tags: ["boundary"], status: "accepted", swatch: ["#e9e4d8", "#9c9486"] },
      { name: "Sprinkler", kind: "model", tool: "blender", tags: ["water"], status: "accepted", swatch: ["#4b7d4e", "#2e3a2f"] }
    ]},
    { name: "Tools", items: [
      { name: "Claw hammer", kind: "model", tool: "blender", tags: ["pickup"], status: "pending", swatch: ["#8f9399", "#6b4426"] },
      { name: "Push mower", kind: "model", tool: "blender", tags: ["player", "vehicle"], status: "accepted", swatch: ["#d23b31", "#2b2b2e"] },
      { name: "Leaf blower", kind: "model", tool: "blender", tags: ["pickup"], status: "accepted", swatch: ["#e3b52f", "#38383c"] }
    ]},
    { name: "Terrain & materials", items: [
      { name: "Yard ground", kind: "mesh", tool: "blender", tags: ["terrain"], status: "pending", swatch: ["#5fa04a", "#3c7a33"] },
      { name: "Fence paint", kind: "material", tool: "mm", tags: ["boundary", "weathered"], status: "pending", swatch: ["#ece8df", "#8b857a"] },
      { name: "Lawn stripes", kind: "shader", tool: "godot", tags: ["terrain"], status: "accepted", swatch: ["#6db455", "#4d913c"] },
      { name: "Ember", kind: "sprite", tool: "krita", tags: ["fx"], status: "pending", swatch: ["#ff8a2b", "#5a1f0c"] }
    ]},
    { name: "Sound", items: [
      { name: "Mower idle", kind: "sfx", tool: "sc", tags: ["mower", "loop"], status: "making", swatch: ["#6e6cf0", "#2b2a5c"] },
      { name: "Bee buzz", kind: "sfx", tool: "sc", tags: ["nature", "loop"], status: "pending", swatch: ["#d6a23f", "#2f2a1f"] },
      { name: "Sizzle", kind: "sfx", tool: "surge", tags: ["fx"], status: "pending", swatch: ["#d6493a", "#2a1715"] },
      { name: "Yard theme", kind: "music", tool: "surge", tags: ["music"], status: "accepted", swatch: ["#4cae5f", "#1d2c1f"] }
    ]}
  ],
  makingSteps: [
    "Opened mower_idle.scd",
    "Built SynthDef \\twoStroke (Pulse + LPF + rattle)",
    "Tuned 38 Hz fundamental, 0.12 jitter",
    "Rendering 4.0 s loop, 48 kHz",
    "Crossfading loop seam",
    "Normalising to −16 LUFS"
  ],
  conversation: [
    { who: "me", text: "Put a beehive in the oak tree, give it a buzz you can hear when you get close, and the claw hammer looks like a lollipop — remake it.", sel: "Oak · scenes/yard/back_yard.tscn" },
    { who: "jm", text: "On it. I'll model the hive in Blender from the art bible's prop rules, patch a buzz in SuperCollider, and rebuild the hammer from the existing source rather than starting over." },
    { who: "steps", title: "Blender · beehive.blend", tool: "blender", steps: [
      ["object.add cylinder 'Beehive'", "0.4s"], ["modifier.add Subdivision levels=2", "0.2s"], ["geometry_nodes 'Comb Rings' rings=7", "1.1s"], ["material.assign 'Wax' from bible palette", "0.3s"], ["export.gltf art/props/beehive.glb", "0.9s"]
    ]},
    { who: "steps", title: "SuperCollider · bee_buzz.scd", tool: "sc", steps: [
      ["SynthDef \\buzz Saw 210Hz + BPF + LFNoise1", "0.1s"], ["render 6.0 s loop → bee_buzz.wav", "2.4s"], ["loudness −20 LUFS (sfx target)", "0.2s"]
    ]},
    { who: "steps", title: "Blender · claw_hammer.blend", tool: "blender", steps: [
      ["edit head: bevel 3 mm, claw split 18°", "0.6s"], ["handle: wrap grip curve, 9 turns", "0.8s"], ["apply scale, pivot at grip", "0.1s"]
    ]},
    { who: "jm", text: "Done. The hive hangs at 2.6 m on the oak's second branch; the buzz is an AudioStreamPlayer3D with a 6 m falloff. Checks passed — review it below." },
    { who: "change", id: "YD-41" }
  ]
};
