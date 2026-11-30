shader_type spatial;
// Greybox grass blades. Each blade's height follows the lawn's grass mask:
// INSTANCE_CUSTOM.rg is the blade's cell in the mask, .b a random sway phase,
// .a a random shade so neighbouring blades differ.
// The mask's red is height, green the mowing stripe: cut grass mowed one way
// draws lighter, the other way darker. Blue marks bare patches: no blade on
// bare soil (1), a sprout growing to a full short blade on sown soil (0.5 to 0).
// The lawn (GrassMask) also draws a few blade kinds and colour patches; the
// tall grass leaves their shares and strengths at 0 and keeps plain blades.
render_mode cull_disabled, specular_disabled;

uniform sampler2D mask : hint_default_white, filter_linear, repeat_disable;
// Blade height (metres) of a tall cell and of a cut one.
uniform float tall_height = 0.40;
uniform float short_height = 0.035;
// Blade-to-blade brightness spread (share of the colour).
uniform float shade_spread = 0.3;
// Lawn greens: #4a7f3c at the root (a step lighter than palette #3e6b35 so the
// gaps between blades read green, not black), palette #6fa34a at the tip.
uniform vec3 base_color : source_color = vec3(0.290, 0.498, 0.235);
uniform vec3 tip_color : source_color = vec3(0.435, 0.639, 0.290);
// How far (metres) a tall blade's tip sways.
uniform float sway = 0.035;
// How much lighter or darker (share of the colour) a mowed stripe draws.
uniform float stripe_strength = 0.35;
// Grass pushed over by feet, the mower or the gas can: per mask cell the
// world-space XZ push (RG, 0.5 none), read at the blade's root.
uniform sampler2D bend_map : filter_linear, repeat_disable;
uniform mat4 world_to_mask;
uniform float bend_strength = 0.0;
// A fully pushed blade's tip moves this share of its height sideways and
// drops this share down.
uniform float bend_lean = 0.85;
uniform float bend_drop = 0.6;
// Share of blades gone to seed (tall grass only; the lawn keeps 0): their
// top fifth turns seed_color.
uniform float seed_share = 0.0;
uniform vec3 seed_color : source_color = vec3(0.725, 0.514, 0.310);
// Sun shining through a blade from behind (share of its colour), stronger at the tip.
uniform float backlight = 0.35;
// Blades thin out with distance from the camera: from fade_start to fade_end
// metres, up to fade_share of them shrink away (fade_end 0: no thinning).
uniform float fade_start = 0.0;
uniform float fade_end = 0.0;
uniform float fade_share = 0.9;
// Blade kinds, picked per blade from its sway phase (shares of all blades;
// the rest are plain blades, some finer): broad flat blades, low rounded
// clover-like leaves, and thin stalks that carry a seed head while uncut.
uniform float broad_share = 0.0;
uniform float leaf_share = 0.0;
uniform float stalk_share = 0.0;
// Share of blades drawn finer (narrower, a little taller).
uniform float fine_share = 0.0;
// Furthest a blade's tip curls forward (m, before scaling).
uniform float curl = 0.0;
// Patches across the lawn, one texel per mask cell (filtered smooth):
// R lush (where the grass grows dense), G dry. Lush blades draw toward
// lush_color, dry ones toward dry_color, by these strengths.
uniform sampler2D patches : hint_default_black, filter_linear, repeat_disable;
// Palette #3e6b35 (hedge green): the lush, darker grass.
uniform vec3 lush_color : source_color = vec3(0.243, 0.420, 0.208);
// Palette #6fa34a dried toward sun-warm wood #b9834f (the tall grass's tip).
uniform vec3 dry_color : source_color = vec3(0.508, 0.608, 0.295);
uniform float lush_strength = 0.0;
uniform float dry_strength = 0.0;

varying float tip;
varying float grown;
varying float stripe;
varying float shade;
varying float seeded;
varying float lush;
varying float dry;
varying float leafy;

void vertex() {
	vec3 blade_root = (MODEL_MATRIX * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
	if (fade_end > fade_start) {
		float far = smoothstep(fade_start, fade_end, distance(blade_root, CAMERA_POSITION_WORLD)) * fade_share;
		VERTEX *= clamp((fract(INSTANCE_CUSTOM.b * 7.31) - far) * 10.0 + 1.0, 0.0, 1.0);
	}
	vec4 cell = textureLod(mask, INSTANCE_CUSTOM.rg, 0.0);
	float sprout = cell.b > 0.75 ? 0.0 : clamp(1.0 - 2.0 * cell.b, 0.0, 1.0);
	VERTEX *= sprout;
	grown = cell.r;
	stripe = cell.g;
	shade = 1.0 + (INSTANCE_CUSTOM.a - 0.5) * shade_spread;
	seeded = (fract(INSTANCE_CUSTOM.b * 13.7) < seed_share ? 1.0 : 0.0) * step(0.5, grown);
	tip = UV.y;
	vec2 area = textureLod(patches, INSTANCE_CUSTOM.rg, 0.0).rg;
	lush = area.r;
	dry = area.g * (1.0 - area.r);
	// The blade's kind, from its own roll.
	float kind = fract(INSTANCE_CUSTOM.b * 23.17);
	float roll = fract(INSTANCE_CUSTOM.b * 5.13);
	leafy = 0.0;
	if (kind < leaf_share) {
		// A rounded leaf: pinched at the root, widest past the middle, lying
		// out low from its stem.
		leafy = 1.0;
		VERTEX.x *= UV.y > 0.3 ? 4.5 : 0.3;
		VERTEX.y *= 0.4;
		VERTEX.z -= 0.07 * UV.y;
	} else if (kind < leaf_share + broad_share) {
		VERTEX.x *= 1.7;
		VERTEX.y *= 0.85;
	} else if (kind < leaf_share + broad_share + stalk_share) {
		VERTEX.x *= 0.35;
		VERTEX.y *= mix(1.0, 1.35, grown);
		seeded = step(0.5, grown);
	} else if (kind < leaf_share + broad_share + stalk_share + fine_share) {
		VERTEX.x *= 0.6;
		VERTEX.y *= 1.1;
	}
	// Some blades curl their tips forward, some stand straighter.
	VERTEX.z -= curl * roll * UV.y * UV.y * (1.0 - leafy);
	VERTEX.y *= mix(short_height, tall_height, grown);
	float phase = TIME * 1.6 + INSTANCE_CUSTOM.b * 6.2831;
	VERTEX.x += sin(phase) * sway * UV.y * UV.y * grown;
	vec2 bend_uv = (world_to_mask * vec4(blade_root, 1.0)).xz;
	vec2 push = (textureLod(bend_map, bend_uv, 0.0).rg * 2.0 - 1.0) * bend_strength;
	float amount = min(length(push), 1.0);
	if (amount > 0.02) {
		float blade_height = length(MODEL_MATRIX[1].xyz) * mix(short_height, tall_height, grown) * sprout;
		float curve = UV.y * UV.y;
		vec3 offset = vec3(push.x, 0.0, push.y) * (bend_lean * blade_height * curve)
			- vec3(0.0, amount * bend_drop * blade_height * curve, 0.0);
		VERTEX += inverse(mat3(MODEL_MATRIX)) * offset;
	}
	NORMAL = vec3(0.0, 1.0, 0.0);
}

void fragment() {
	vec3 root_colour = mix(base_color, dry_color, dry * dry_strength * 0.5);
	vec3 tip_colour = mix(tip_color, dry_color, dry * dry_strength);
	vec3 colour = mix(root_colour, tip_colour, tip);
	colour = mix(colour, lush_color, clamp(lush * lush_strength + leafy * 0.35, 0.0, 1.0));
	colour = mix(colour, seed_color, seeded * smoothstep(0.8, 0.95, tip));
	float cut = 1.0 - smoothstep(0.3, 0.7, grown);
	ALBEDO = colour * shade * (1.0 + (stripe - 0.5) * stripe_strength * cut);
	// Both faces light as if facing the sky: with cull_disabled a back face
	// gets its normal flipped to point down, which drew half the blades black.
	NORMAL = normalize((VIEW_MATRIX * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
	BACKLIGHT = ALBEDO * backlight * (0.4 + 0.6 * tip);
	ROUGHNESS = 0.9;
}
