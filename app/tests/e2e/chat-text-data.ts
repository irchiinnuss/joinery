// A reply with every construct an agent writes (chat-text.spec.ts, contrast.spec.ts).
export const EVERYTHING = `# Lawn terrain: what changed

The lawn now has **dents and bumps**, with *gentle* slopes and ~~no flat patches~~. Heights come from \`heights_at(x, z)\`, and the HUD shows them from \`game/ui/hud.gd:12\`; see [the noise docs](https://docs.godotengine.org/en/stable/classes/class_fastnoiselite.html).

## Steps

1. Read the ground section
   - \`res://game/yardgen/yard_gen.gd\`
   - the art bible
     1. palette
     2. scale
2. Added a height pass
3. Rebuilt the collision

- [x] Heights follow the noise
- [x] Collision matches
- [ ] Tune the bump size with you

### The height pass

\`\`\`gdscript
# Bumps are small: a tenth of a metre at most.
func height_at(x: float, z: float) -> float:
    var n := noise.get_noise_2d(x * 0.35, z * 0.35)
    return clampf(n * BUMP, -0.1, 0.1) # metres
\`\`\`

\`\`\`python
def bake(mesh: Mesh, size: int = 64) -> list[float]:
    """Heights for the collider."""
    return [height_at(x, z) for x in range(size) for z in range(size)]
\`\`\`

> The art bible asks for a lived-in yard: nothing sharper than a mower would leave.

| Setting | Before | After | Where it lives in the project |
|:--|--:|--:|:-:|
| Bump height | 0 m | 0.1 m | \`yard_gen.gd\` |
| Noise frequency | n/a | 0.35 | \`yard_gen.gd\` |
| Collision cells | 16 | 64 | \`yard_collision.gd\` |

---

The height is $h(x, z) = A \\cdot n(fx, fz)$ with $A = 0.1$, so the steepest slope is

$$
\\left|\\nabla h\\right| \\le 2\\pi f A \\approx 0.22
$$

or about \\(12^\\circ\\). Averaged over the lawn:

\\[
\\bar{h} = \\frac{1}{N} \\sum_{i=1}^{N} h_i = 0
\\]
`;
