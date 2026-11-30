extends CanvasLayer
## Player HUD, built in code, as little as possible over the game:
## - a crosshair that brightens and grows a little over something usable
##   (with a gun in hand, group gun, a gun sight instead: four ticks round a
##   dot that spread with each shot and settle back; a shot that hits a
##   critter or a player flashes an X over it); every bar has an ink edge a
##   whole number of screen pixels wide (at least EDGE_PX), so it reads on
##   pale sky too;
## - under it, its key as a paper keycap and one or two words ("[E] Pick
##   up"; short_verb()): while looking at something, or with a tool in the
##   hands what use_tool does with it now ("[LMB] Pull"; nothing when it has
##   nothing to do), or "[R] Reload" for a gun that is empty or nearly
##   (FunRifle.wants_reload, the ammo chip turns brick at 0); a locked tool's
##   price shows in brick ("[E] Locked $350"); a pad button, stick or mouse
##   button is drawn as itself instead (prompt_glyph, input_glyph.gd), and
##   the prompt follows the device last used and any rebinding; a gas
##   machine with a dry tank (fuel_empty()) adds a brick fuel-can tag with
##   "Empty" (prompt_empty), in place of the start word when held; a held
##   tool's interact_verb() ("Fill": the gas can by a tank) takes the keycap
##   before its use_prompt;
## - top left, the yard's "% fixed" total as one bar with a lawn doodle on a
##   paper sticker (when the level has a JobMeter; each task's own percent
##   shows on the win screen), and a switch counter on levels with switches.
##   The bar slides to a new total; passing 25, 50 and 75% pops the percent
##   with a soft tick; a task finished (JobMeter.task_completed) pops it
##   harder, chimes (part_done.wav) and says "Hedge done!" on the toast line;
##   the job finished (job_completed) stamps a big DONE! sticker over the
##   screen with yard_done.wav (UiSounds.play_once, on every player);
## - top right, the wallet as a gold sticker (progression careers);
## - bottom: the fullness chip from the grill, a held gun's rounds (right);
##   notes (show_note) go to the one toast line (Menus.toast).
## `hint` keeps the whole hint as plain text (what a screen reader reads, and
## what tests check) but is never drawn; with Settings access/show_hints on,
## `hint_line` shows it as one small line under the prompt.
## When the level's YardReplay (group yard_replay) is playing the end-of-job
## replay, the HUD hides and the win screen waits for its `finished` signal.
## In a career job (Career.in_job) the win screen also shows the pay as a
## receipt (progression) and a Home button. The win screen bounces in, deals
## its receipt chips one by one with a rising tick, counts the total up and
## lands it with the cash register; the wallet top right waits for that and
## then counts up too. A golden ticket shines once just over the card, in
## line with its chip (Tickets.shine). The first press while it plays only finishes it
## (swallowed, so a held or mashed key never leaves the screen by accident);
## reduced motion keeps the sounds and a short count with nothing moving.
## A joining player can't restart the crew's yard or take it home (the host
## decides), so its Again! and Back home are off ("Host only").
## Held crew_board (Tab) shows the crew board (child CrewBoard, crew_board.gd).

const CROSSHAIR_SIZE := 4.0
const CROSSHAIR_LENGTH := 11.0
const IDLE_COLOUR := Color(1.0, 0.97, 0.9, 0.85)
const ACTIVE_COLOUR := Color(1.0, 0.83, 0.42, 1.0)
## A dark edge round every crosshair bar, so it reads on pale ground and sky
## too: EDGE_PX screen pixels at 1080p, rounded to whole screen pixels and
## never under EDGE_MIN.
const BAR_EDGE := Color(0.11, 0.09, 0.07, 0.9)
const EDGE_PX := 2.0
const EDGE_MIN := 2.0
## The plain cross's size while something usable is in view.
const TARGET_SCALE := 1.15
## The hit marker: four diagonal ticks HIT_TICK long, HIT_GAP from the
## centre, shown HIT_SECONDS, popping from HIT_FROM.
const HIT_TICK := 10.0
const HIT_GAP := 7.0
const HIT_SECONDS := 0.12
const HIT_FROM := 0.6
## Sounds (UiSounds.play_once; each is skipped while its file is missing).
const YARD_DONE_SOUND := "res://audio/sfx/yard_done.wav"
const PART_DONE_SOUND := "res://audio/sfx/part_done.wav"
const TICK_SOUND := "res://audio/sfx/case_tick.wav"
const COIN_SOUND := "res://audio/sfx/coin_flip.wav"
const CASH_SOUND := "res://audio/sfx/cash_register.wav"
const RARE_SOUND := "res://audio/sfx/reveal_rare.wav"
## The DONE! sticker: its size at 1080p, the stamp-in (scale from, s), how
## long it stays and its tilt (degrees).
const DONE_TEXT := 120
const DONE_FROM := 1.6
const DONE_IN := 0.25
const DONE_HOLD := 0.7
const DONE_TILT := -8.0
## The job bar: how long it slides to a new total, the quarter marks that pop
## the percent, and the pops (scale) for a mark and a finished task.
const BAR_SLIDE := 0.25
const BAR_MARKS: Array[int] = [25, 50, 75]
const MARK_POP := 1.12
const TASK_POP := 1.25
## The win screen: chips pop in from CHIP_FROM over CHIP_TIME, CHIP_GAP s
## apart, the tick rising CHIP_PITCH a chip (to PITCH_MAX); the total counts
## up over COUNT_TIME (COUNT_TIME_STILL with reduced motion) and lands with
## a TOTAL_PUNCH; the wallet then counts up over WALLET_TIME with a
## WALLET_POP. Presses in the first SKIP_GRACE s (real time) are ignored.
const CHIP_FROM := 0.6
const CHIP_TIME := 0.18
const CHIP_GAP := 0.15
const CHIP_PITCH := 0.12
const PITCH_MAX := 1.41
const COUNT_TIME := 0.5
const COUNT_TIME_STILL := 0.3
const TOTAL_PUNCH := 1.2
const WALLET_TIME := 0.5
const WALLET_POP := 1.15
const SKIP_GRACE := 0.25
## The golden ticket's shine waits up to this many frames for the receipt
## row to settle (_shine_ticket).
const SHINE_SETTLE_FRAMES := 6
const Tickets := preload("res://game/shop/tickets.gd")
## Sizes at 1080p: the HUD's edge margin, the win screen's task bars, the
## job bar, and how far under the crosshair the hint line sits.
const MARGIN := 32.0
const TASK_BAR := Vector2(120, 16)
const YARD_BAR := Vector2(260, 18)
const YARD_ICON := 40.0
## Screen share available for detailed key hints in the lower right.
const PROMPT_START := 0.56
## Words that join the verb they follow in a short prompt ("Pick up").
const PARTICLES := ["up", "down", "on", "off", "in", "out", "back", "over", "away"]
## The setting that shows the hint line (off by default).
const HINTS_SECTION := "access"
const HINTS_KEY := "show_hints"
## Gun sight: ticks RETICLE_TICK px long, RETICLE_GAP px from the centre,
## pushed out RETICLE_KICK px a shot (up to RETICLE_MAX), back at RETICLE_SETTLE px/s.
const RETICLE_TICK := 9.0
const RETICLE_THICK := 3.0
const RETICLE_GAP := 6.0
const RETICLE_DOT := 3.0
const RETICLE_KICK := 7.0
const RETICLE_MAX := 22.0
const RETICLE_SETTLE := 60.0
const FIRE_WARNING_SCRIPT := preload("res://game/ui/fire_warning.gd")
const CREW_BOARD_SCRIPT := preload("res://game/ui/crew_board.gd")
const HeldTool := preload("res://game/tools/held_tool.gd")
const HandItemScript := preload("res://game/hangout/hand_item.gd")
const MessIcons := preload("res://game/lobby/mess_icons.gd")
const InputGlyph := preload("res://features/controller/input_glyph.gd")
const FuelCanIcon := preload("res://game/ui/fuel_can_icon.gd")
## The drawn pad button's side at 1080p.
const GLYPH_SIDE := 46.0
## The job card leans this way (degrees); the wallet leans the other.
const CARD_TILT := -2.0

var crosshair: Control
## The whole hint as plain text ("E: Pick up the rake  ·  …"). Never drawn.
var hint: Label
## The detailed hint in the lower right, only with show_hints on.
var hint_line: Label
## The lower-right context prompt: a keycap and one or two words,
## shown only while looking at something usable.
var prompt: HBoxContainer
var prompt_key: Label
var prompt_verb: Label
## The pad button (or mouse button) of the prompt, drawn; the keycap shows keys.
var prompt_glyph: Control
## The dry-tank tag after the prompt: a drawn fuel can and "Empty" in brick.
var prompt_empty: HBoxContainer
## The wallet, top right (progression careers).
var money_label: Label
## A held gun's rounds ("12/30"), bottom right; hidden otherwise.
var ammo_label: Label
var counter: Label
## Display names for the job's task nodes; any other node shows its name.
const TASK_NAMES := {
	"Lawn": "Lawn",
	"TallGrass": "Tall grass",
	"Patio": "Patio",
	"HouseWallGrime": "House wall",
	"HedgeLine": "Hedge",
}

## The top-left bar: "Yard fixed", a bar and the level JobMeter's weighted
## total (yard_percent), all on one line.
var job_card: PanelContainer
var yard: Label
var yard_percent: Label
var yard_bar: ProgressBar
## "Too full. Sit down on a chair." and the fullness from the grill.
var fullness_label: Label
## A short message above the fullness line (the pool test kit's reading); show_note sets it.
var note_label: Label
## "Fire!" with an arrow to the nearest fire, while any cell burns (FireWarning).
var fire_warning: Control
var _note_serial: int = 0
var _fullness: Node = null
var _job: Node = null
var win_panel: Control
## The end panel's heading: "Yard done!" for a finished job, else "You made it out!".
var win_title: Label
var win_time_label: Label
var win_switches_label: Label
## The finished job's tasks, three to a row.
var win_tasks: GridContainer
## The job's pay lines and the wallet as plain text (progression jobs only;
## screen readers and tests read it, the receipt chips show it).
var win_pay_label: Label
## The receipt: pay, time bonus and spotless bonus chips and the big total.
var win_receipt: HBoxContainer
var win_total: Label
## The yard's total: a lawn doodle, one bar and the percent.
var win_yard_bar: ProgressBar
var win_yard_percent: Label
## Back to the home yard after a career job (hidden otherwise).
var home_button: Button
var again_button: Button
var menu_button: Button
var _bars: Array[ColorRect] = []
## Each bar's edge, sized again when the window changes (_size_edges).
var _edges: Array[ColorRect] = []
## The hit marker over the crosshair (four diagonal ticks), hidden but for a blink.
var hit_marker: Control
var _hit_tween: Tween = null
## The DONE! sticker's own layer (over the replay), while it shows.
var done_layer: CanvasLayer = null
## The job bar's slide and the percent's pop.
var _bar_tween: Tween = null
var _pop_tween: Tween = null
var _shown_total: int = -1
## The win screen's deal and count (null when done), and when it began
## (Time.get_ticks_msec, for the SKIP_GRACE in real time).
var _win_tween: Tween = null
var _win_started_ms: int = 0
## True after eating a press while the receipt counted: its release goes too.
var _eat_release: bool = false
## The wallet as shown: held at the old money while a paid job's receipt
## counts, then counted up to the new.
var _wallet_shown: int = -1
var _wallet_tween: Tween = null
## True once the finished job's pay has landed in the shown wallet.
var _wallet_landed: bool = false
## The golden ticket's chip on the receipt and its shine (once per win).
var ticket_chip: Control = null
## win_total's holder in the receipt row (_hold).
var _total_holder: Control = null
var _shine: CanvasLayer = null
var _shone: bool = false
## The plain cross and the gun sight, both inside `crosshair`.
var _plain: Control
var gun_sight: Control
var _ticks: Array[ColorRect] = []
## The held gun the sight follows, and how far its ticks are pushed out (px).
var _gun: Node = null
var _spread: float = 0.0
## What the labels show, kept so a language or device change can draw them again.
var _target: Node = null
var _score: int = 0
var _win_result: Dictionary = {}
## The HUD's root control; hidden while the end-of-job replay plays.
var _root: Control
## The replay the win screen is waiting on, or null.
var _waiting_replay: Node = null


## "m:ss.cc" for a time in seconds.
static func format_time(seconds: float) -> String:
	var minutes: int = floori(seconds / 60.0)
	return "%d:%05.2f" % [minutes, seconds - float(minutes) * 60.0]


func _ready() -> void:
	layer = 5
	var root := Control.new()
	root.name = "HudRoot"
	root.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(root)
	_root = root

	crosshair = Control.new()
	crosshair.name = "Crosshair"
	crosshair.set_anchors_and_offsets_preset(Control.PRESET_CENTER)
	crosshair.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root.add_child(crosshair)
	_plain = _sub_control("Plain")
	_add_bar(Vector2(CROSSHAIR_LENGTH * 2.0, CROSSHAIR_SIZE), _plain)
	_add_bar(Vector2(CROSSHAIR_SIZE, CROSSHAIR_LENGTH * 2.0), _plain)
	gun_sight = _sub_control("GunSight")
	gun_sight.visible = false
	_add_bar(Vector2(RETICLE_DOT, RETICLE_DOT), gun_sight)
	for i: int in 4:
		var flat: bool = i < 2
		_ticks.append(_add_bar(Vector2(RETICLE_TICK, RETICLE_THICK) if flat else Vector2(RETICLE_THICK, RETICLE_TICK), gun_sight))
	_layout_sight()
	_build_hit_marker()
	get_viewport().size_changed.connect(_size_edges)
	_size_edges()

	_build_top_left(root)
	_build_top_right(root)
	_build_bottom(root)
	_build_prompt(root)
	fire_warning = FIRE_WARNING_SCRIPT.new()
	root.add_child(fire_warning)
	_find_job()
	if _job == null:
		_find_job.call_deferred()
	_build_win_panel(root)
	var board: Node = CREW_BOARD_SCRIPT.new()
	board.name = "CrewBoard"
	add_child(board)

	var player: Node = get_parent()
	if player.has_signal(&"target_changed"):
		player.connect(&"target_changed", _on_target_changed)
	_fullness = player.get_node_or_null(^"Fullness")
	if _fullness != null:
		_fullness.connect(&"changed", _on_fullness_changed.unbind(1))
		_fullness.connect(&"full_changed", _on_fullness_state.unbind(1))
		_fullness.connect(&"seated_changed", _on_fullness_state.unbind(2))
	_on_fullness_changed()
	GameEvents.score_changed.connect(_on_score_changed)
	GameEvents.level_completed.connect(show_win)
	var controller: Node = get_node_or_null(^"/root/Controller")
	if controller != null and controller.has_signal(&"device_changed"):
		controller.connect(&"device_changed", _on_device_changed)
	_on_target_changed(null)
	_on_score_changed(0)


func _notification(what: int) -> void:
	if what == NOTIFICATION_TRANSLATION_CHANGED and counter != null:
		_on_target_changed(_target)
		_on_score_changed(_score)
		_on_job_changed()
		if win_panel.visible:
			_render_win()


## Shows the win screen for a `level_completed` result and focuses Play again.
## While the end-of-job replay plays, the HUD hides and the screen waits for it.
func show_win(result: Dictionary) -> void:
	hint.visible = false
	hint_line.visible = false
	crosshair.visible = false
	_win_result = result
	_shone = false
	var replay: Node = playing_replay()
	if replay != null:
		_waiting_replay = replay
		_root.visible = false
		if not replay.is_connected(&"finished", _on_replay_finished):
			replay.connect(&"finished", _on_replay_finished, CONNECT_ONE_SHOT)
		return
	_open_win()


## The yard replay (group yard_replay) that is playing now, or null.
func playing_replay() -> Node:
	for node: Node in get_tree().get_nodes_in_group(&"yard_replay"):
		if node.has_method(&"is_playing") and bool(node.call(&"is_playing")) and node.has_signal(&"finished"):
			return node
	return null


## True while the win screen waits for the replay to end.
func waiting_for_replay() -> bool:
	return is_instance_valid(_waiting_replay)


func _on_replay_finished() -> void:
	_waiting_replay = null
	_root.visible = true
	_open_win()


func _open_win() -> void:
	hint.visible = false
	crosshair.visible = false
	_render_win()
	win_panel.visible = true
	if home_button.visible and not home_button.disabled:
		home_button.grab_focus.call_deferred()
	elif not again_button.disabled:
		again_button.grab_focus.call_deferred()
	else:
		menu_button.grab_focus.call_deferred()
	var panel: Control = win_panel.find_child("Panel", true, false) as Control
	if panel != null and get_node_or_null(^"/root/YardUi") != null:
		YardUi.appear(panel, 0.85)
	_play_receipt.call_deferred()


## True while the win screen deals its receipt and counts the total.
func win_counting() -> bool:
	return _win_tween != null and _win_tween.is_valid() and _win_tween.is_running()


## Deals the receipt's chips one by one (each pops in with a tick a little
## higher than the last; a ticket chip flips a coin), counts the total up and
## lands it with the cash register, then the wallet counts up and a dropped
## golden ticket shines over its chip. Reduced motion: no pops, a short count.
func _play_receipt() -> void:
	_stop_win_tween()
	_win_started_ms = Time.get_ticks_msec()
	var still: bool = Settings.reduced_motion()
	var chips: Array[Control] = []
	for child: Node in win_receipt.get_children():
		if child != _total_holder and child.get_child_count() > 0 and child.get_child(0) is Control:
			chips.append(child.get_child(0) as Control)
	var total: int = int(Career.last_pay.get("total", 0)) if win_receipt.visible else 0
	if not win_receipt.visible:
		_land_wallet()
		return
	_win_tween = create_tween()
	var pitch: float = 1.0
	for chip: Control in chips:
		chip.pivot_offset = chip.size * 0.5
		if not still:
			chip.scale = Vector2.ONE * CHIP_FROM
			chip.modulate.a = 0.0
		var sound: String = COIN_SOUND if chip == ticket_chip else TICK_SOUND
		_win_tween.tween_callback(_play.bind(sound, -8.0, pitch))
		if not still:
			_win_tween.tween_property(chip, ^"modulate:a", 1.0, CHIP_TIME * 0.5)
			_win_tween.parallel().tween_property(chip, ^"scale", Vector2.ONE, CHIP_TIME) \
				.set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
		_win_tween.tween_interval(CHIP_GAP)
		pitch = minf(pitch + CHIP_PITCH, PITCH_MAX)
	win_total.text = "+$0"
	_win_tween.tween_method(_show_total, 0, total, COUNT_TIME_STILL if still else COUNT_TIME)
	_win_tween.tween_callback(_land_total.bind(total, true))


func _show_total(amount: int) -> void:
	win_total.text = "+$%d" % amount


## The total lands: its final words, the cash register (`ring`), a punch,
## then the wallet and the golden ticket.
func _land_total(total: int, ring: bool) -> void:
	win_total.text = "+$%d" % total
	if ring:
		_play(CASH_SOUND, -4.0, 1.0)
		if not Settings.reduced_motion():
			win_total.scale = Vector2.ONE * TOTAL_PUNCH
			var punch: Tween = win_total.create_tween()
			punch.tween_property(win_total, ^"scale", Vector2.ONE, 0.2) \
				.set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	_land_wallet()
	_shine_ticket(ring)


## Skips the deal and count to their end state (no more sounds).
func finish_receipt() -> void:
	if not win_counting():
		return
	_stop_win_tween()
	for child: Node in win_receipt.get_children():
		if child.get_child_count() > 0 and child.get_child(0) is Control and child != _total_holder:
			(child.get_child(0) as Control).scale = Vector2.ONE
			(child.get_child(0) as Control).modulate.a = 1.0
	_land_total(int(Career.last_pay.get("total", 0)), false)


func _stop_win_tween() -> void:
	if _win_tween != null and _win_tween.is_valid():
		_win_tween.kill()
	_win_tween = null


## The first fresh press while the receipt counts finishes it and is eaten,
## so neither a mashed button nor a key still held from the job leaves the
## screen; presses in the first SKIP_GRACE s are eaten too.
func _input(event: InputEvent) -> void:
	if not (event is InputEventKey or event is InputEventJoypadButton or event is InputEventMouseButton):
		return
	if not event.is_pressed() and _eat_release:
		# The release of an eaten press is eaten too (a button acts on it).
		_eat_release = false
		get_viewport().set_input_as_handled()
		return
	if not win_counting() or event.is_echo() or not event.is_pressed():
		return
	get_viewport().set_input_as_handled()
	_eat_release = true
	if Time.get_ticks_msec() - _win_started_ms >= roundi(SKIP_GRACE * 1000.0):
		finish_receipt()


## A dropped golden ticket shines once (Tickets.shine), just outside the
## win card in line with its chip: the chip turns gold and stays so; `sound`
## plays reveal_rare.
func _shine_ticket(sound: bool) -> void:
	if _shone or ticket_chip == null or not is_instance_valid(ticket_chip) or not win_panel.visible:
		return
	_shone = true
	ticket_chip.add_theme_stylebox_override(&"panel", YardTheme.sticker(YardTheme.GOLD, Vector2(20, 10), Vector2(4, 5), 14.0, 3.0))
	if sound:
		_play(RARE_SOUND, -4.0, 1.0)
	# Once the row has laid out its landed total and the gold chip (a frame
	# or a few: the chip's holder and then the row resize in turn).
	var was: Rect2 = Rect2()
	for _frame: int in SHINE_SETTLE_FRAMES:
		await get_tree().process_frame
		if not is_instance_valid(ticket_chip):
			return
		var now: Rect2 = ticket_chip.get_global_rect()
		if now.is_equal_approx(was):
			break
		was = now
	if is_instance_valid(ticket_chip) and win_panel.visible:
		# Outside the win card, so it never hides the task bars or the chips.
		# The card leans (YardUi), so its corners poke past its unturned
		# rect: clear its whole turned box.
		var card: Control = win_panel.find_child("Panel", true, false) as Control
		var clear: Rect2 = card.get_global_transform() * Rect2(Vector2.ZERO, card.size) if card != null else Rect2()
		_shine = Tickets.shine(self, ticket_chip, clear)


## The wallet shown top right: held at what it was while a finished job's
## pay is on its way in, then counted up to the money with a pop.
func _land_wallet() -> void:
	var profile: Node = get_node_or_null(^"/root/Profile")
	if money_label == null or profile == null:
		return
	var money: int = int(profile.get(&"money"))
	var from: int = _wallet_shown if _wallet_shown >= 0 else money
	_wallet_shown = money
	_wallet_landed = true
	if from == money or Settings.reduced_motion() or not money_label.visible:
		money_label.text = "$%d" % money
		return
	if _wallet_tween != null and _wallet_tween.is_valid():
		_wallet_tween.kill()
	money_label.scale = Vector2.ONE * WALLET_POP
	_wallet_tween = money_label.create_tween().set_parallel(true)
	_wallet_tween.tween_method(func(amount: int) -> void: money_label.text = "$%d" % amount, from, money, WALLET_TIME)
	_wallet_tween.tween_property(money_label, ^"scale", Vector2.ONE, WALLET_TIME) \
		.set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)


func _render_win() -> void:
	var result: Dictionary = _win_result
	win_time_label.text = format_time(float(result.get("time", 0.0)))
	home_button.visible = Career.in_job()
	# The one primary: Home after a career job, else Again!.
	home_button.theme_type_variation = &"Button"
	again_button.theme_type_variation = &"SecondaryButton" if home_button.visible else &"Button"
	# Only the host restarts the crew's yard or takes it home (the server
	# checks too).
	var guest: bool = not Career.is_authority()
	for host_only: Button in [again_button, home_button]:
		host_only.disabled = guest
		host_only.focus_mode = Control.FOCUS_NONE if guest else Control.FOCUS_ALL
		host_only.tooltip_text = tr("Host only") if guest else ""
	win_pay_label.text = Career.pay_text() if Career.in_job() else ""
	win_pay_label.visible = false
	_render_receipt(Career.last_pay if not win_pay_label.text.is_empty() else {})
	var total: int = floori(float(_job.call(&"total"))) if is_instance_valid(_job) else 0
	win_yard_bar.value = total
	win_yard_bar.theme_type_variation = &"PanelBarDone" if total >= 100 else &"PanelBar"
	win_yard_percent.text = tr("%d%%") % total
	win_yard_bar.get_parent().visible = is_instance_valid(_job)
	if result.has("tasks"):
		win_title.text = tr("Yard done!")
		var lines: PackedStringArray = []
		for task: Dictionary in result["tasks"]:
			lines.append(_task_text(task))
		win_switches_label.text = "\n".join(lines)
		win_switches_label.visible = false
		_fill_task_cells(win_tasks, result["tasks"], &"PanelBar", &"Label")
		return
	win_title.text = tr("You made it out!")
	win_switches_label.visible = true
	win_switches_label.text = tr("Switches on: %d of %d") % [
		int(result.get("switches", 0)), int(result.get("total", result.get("switches", 0)))
	]


func hide_win() -> void:
	if is_instance_valid(_waiting_replay) and _waiting_replay.is_connected(&"finished", _on_replay_finished):
		_waiting_replay.disconnect(&"finished", _on_replay_finished)
	_waiting_replay = null
	_stop_win_tween()
	if _shine != null and is_instance_valid(_shine):
		_shine.queue_free()
	_shine = null
	_root.visible = true
	win_panel.visible = false
	crosshair.visible = true
	_land_wallet()


## The receipt for a paid job: a coin chip with the pay (a whole yard's
## pay: the spotless share is part of it, since every paid job is a whole
## yard), a stopwatch chip with the time bonus (only when it is not zero), a
## pin chip for each job it opened ("New job!"), a ticket chip when one
## dropped (ticket_chip), and the total big on a gold sticker. Hidden
## without a pay.
func _render_receipt(pay: Dictionary) -> void:
	win_receipt.visible = not pay.is_empty()
	for child: Node in win_receipt.get_children():
		if child != _total_holder:
			win_receipt.remove_child(child)
			child.queue_free()
	if pay.is_empty():
		return
	ticket_chip = null
	var opened: int = (pay.get("unlocked", []) as Array).size() if pay.get("unlocked", []) is Array else 0
	var chips: Array = [
		["coin", "$%d" % (int(pay.get("base", 0)) + int(pay.get("percent_bonus", 0))), true],
		["clock", "+$%d" % int(pay.get("time_bonus", 0)), int(pay.get("time_bonus", 0)) > 0],
		["sparkle", tr("New job!") if opened <= 1 else tr("+%d jobs") % opened, opened > 0],
	]
	var at: int = 0
	for chip: Array in chips:
		if not bool(chip[2]):
			continue
		var made: Control = _hold(_chip(str(chip[0]), str(chip[1])))
		win_receipt.add_child(made)
		win_receipt.move_child(made, at)
		at += 1
	if bool(pay.get("ticket", false)):
		ticket_chip = _chip("star", tr("+1 ticket"))
		ticket_chip.name = "TicketChip"
		var held: Control = _hold(ticket_chip)
		win_receipt.add_child(held)
		win_receipt.move_child(held, at)
	win_total.text = "+$%d" % int(pay.get("total", 0))


## `control` inside a plain Control that takes its size (no container lays
## `control` out, so its own scale and tilt stay put while it pops or leans;
## a container resets those on every layout).
func _hold(control: Control) -> Control:
	var holder := Control.new()
	holder.name = "%sHolder" % control.name
	holder.mouse_filter = Control.MOUSE_FILTER_IGNORE
	holder.size_flags_horizontal = control.size_flags_horizontal
	holder.size_flags_vertical = control.size_flags_vertical
	holder.add_child(control)
	var fit: Callable = func() -> void:
		var want: Vector2 = control.get_combined_minimum_size()
		holder.custom_minimum_size = want
		control.position = Vector2.ZERO
		control.size = want
		control.pivot_offset = want * 0.5
	control.minimum_size_changed.connect(fit)
	fit.call()
	return holder


## A paper chip: a doodle icon and a few words.
func _chip(icon_kind: String, words: String) -> Control:
	var chip := PanelContainer.new()
	chip.theme_type_variation = &"SheetPanel"
	chip.mouse_filter = Control.MOUSE_FILTER_IGNORE
	chip.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	var row := HBoxContainer.new()
	row.add_theme_constant_override(&"separation", UiStyle.px(8))
	chip.add_child(row)
	row.add_child(_icon(icon_kind, 34.0))
	var label := _make_label("Words", HORIZONTAL_ALIGNMENT_LEFT, &"RowLabel", 28)
	label.text = words
	row.add_child(label)
	return chip


func _icon(kind: String, side: float) -> TextureRect:
	var icon := TextureRect.new()
	icon.texture = MessIcons.texture(kind)
	icon.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	icon.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	icon.custom_minimum_size = Vector2(UiStyle.px(side), UiStyle.px(side))
	icon.mouse_filter = Control.MOUSE_FILTER_IGNORE
	return icon


## The win screen: the big tilted title, the time by a stopwatch, the yard's
## total as one bar, the pay receipt (paid jobs), and the buttons (one
## primary). Each task's percent stays in WinTasks for screen readers only.
func _build_win_panel(root: Control) -> void:
	var column: VBoxContainer = VBoxContainer.new()
	column.add_theme_constant_override(&"separation", UiStyle.px(24))
	var time_row := HBoxContainer.new()
	time_row.name = "TimeRow"
	time_row.alignment = BoxContainer.ALIGNMENT_CENTER
	time_row.add_theme_constant_override(&"separation", UiStyle.px(12))
	time_row.add_child(_icon("clock", 52.0))
	win_time_label = _make_label("WinTime", HORIZONTAL_ALIGNMENT_CENTER, &"RowLabel", 56)
	time_row.add_child(win_time_label)
	win_switches_label = _make_label("WinSwitches", HORIZONTAL_ALIGNMENT_CENTER, &"Label")
	var yard_row := HBoxContainer.new()
	yard_row.name = "YardRow"
	yard_row.alignment = BoxContainer.ALIGNMENT_CENTER
	yard_row.add_theme_constant_override(&"separation", UiStyle.px(14))
	yard_row.add_child(_icon("lawn", 48.0))
	win_yard_bar = _bar("WinYardBar", Vector2(420, 26), &"PanelBar")
	yard_row.add_child(win_yard_bar)
	win_yard_percent = _make_label("WinYardPercent", HORIZONTAL_ALIGNMENT_RIGHT, &"RowLabel", 40)
	win_yard_percent.custom_minimum_size.x = UiStyle.px(110)
	yard_row.add_child(win_yard_percent)
	win_tasks = GridContainer.new()
	win_tasks.name = "WinTasks"
	win_tasks.columns = 9
	win_tasks.visible = false
	win_receipt = HBoxContainer.new()
	win_receipt.name = "Receipt"
	win_receipt.alignment = BoxContainer.ALIGNMENT_CENTER
	win_receipt.add_theme_constant_override(&"separation", UiStyle.px(16))
	win_receipt.visible = false
	win_total = _make_label("WinTotal", HORIZONTAL_ALIGNMENT_CENTER, &"MoneyChip", 52)
	win_total.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	win_total.rotation = deg_to_rad(-3.0)
	_total_holder = _hold(win_total)
	win_receipt.add_child(_total_holder)
	win_pay_label = _make_label("WinPay", HORIZONTAL_ALIGNMENT_LEFT, &"PayLabel")
	win_pay_label.visible = false
	var buttons := HBoxContainer.new()
	buttons.name = "Buttons"
	buttons.alignment = BoxContainer.ALIGNMENT_CENTER
	buttons.add_theme_constant_override(&"separation", UiStyle.px(28))
	home_button = UiStyle.button("Back home")
	home_button.name = "BackHome"
	home_button.custom_minimum_size = Vector2(UiStyle.px(300), UiStyle.px(84))
	home_button.visible = false
	home_button.pressed.connect(Career.go_home)
	home_button.set_meta(&"own_look", true)
	again_button = UiStyle.button("Play again")
	again_button.name = "PlayAgain"
	again_button.custom_minimum_size = Vector2(UiStyle.px(300), UiStyle.px(84))
	again_button.pressed.connect(Game.restart_level)
	again_button.set_meta(&"own_look", true)
	menu_button = UiStyle.button("Main menu")
	menu_button.name = "MainMenu"
	menu_button.theme_type_variation = &"SecondaryButton"
	menu_button.custom_minimum_size = Vector2(UiStyle.px(260), UiStyle.px(72))
	menu_button.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	menu_button.set_meta(&"own_look", true)
	menu_button.pressed.connect(Game.quit_to_menu)
	buttons.add_child(home_button)
	buttons.add_child(again_button)
	buttons.add_child(menu_button)
	for node: Control in [time_row, win_switches_label, yard_row, win_tasks, win_receipt, win_pay_label, buttons]:
		column.add_child(node)
	win_panel = UiStyle.page("You made it out!", column)
	win_panel.name = "WinScreen"
	var page_column: Node = win_panel.find_child("Column", true, false)
	win_title = page_column.get_child(0) as Label
	win_title.name = "WinTitle"
	win_title.theme_type_variation = &"DisplayTitle"
	win_title.uppercase = true
	win_title.add_theme_font_size_override(&"font_size", UiStyle.px(96))
	win_panel.theme = UiStyle.build_theme()
	win_panel.visible = false
	root.add_child(win_panel)
	var yard_ui: Node = get_node_or_null(^"/root/YardUi")
	if yard_ui != null:
		yard_ui.call(&"dress_page", win_panel)


## Shows `text` on the one toast line for `seconds`, replacing any note.
func show_note(text: String, seconds: float) -> void:
	if note_label == null:
		return
	note_label.text = text
	var menus: Node = get_node_or_null(^"/root/Menus")
	if menus != null:
		menus.call(&"toast", text, seconds)


func _exit_tree() -> void:
	if GameEvents.level_completed.is_connected(show_win):
		GameEvents.level_completed.disconnect(show_win)
	if GameEvents.score_changed.is_connected(_on_score_changed):
		GameEvents.score_changed.disconnect(_on_score_changed)


func _add_bar(size: Vector2, parent: Control) -> ColorRect:
	var bar := ColorRect.new()
	bar.color = IDLE_COLOUR
	bar.size = size
	bar.position = -size * 0.5
	bar.mouse_filter = Control.MOUSE_FILTER_IGNORE
	parent.add_child(bar)
	_bars.append(bar)
	var edge := ColorRect.new()
	edge.name = "Edge"
	edge.color = BAR_EDGE
	edge.show_behind_parent = true
	edge.mouse_filter = Control.MOUSE_FILTER_IGNORE
	bar.add_child(edge)
	_edges.append(edge)
	_place_edge(edge, edge_width())
	return bar


## The crosshair's ink edge (viewport px): EDGE_PX at 1080p, rounded to a
## whole number of screen pixels and at least EDGE_MIN of them, so canvas
## scaling never blurs it thinner (at 720p: 2 screen px, not 1.3).
func edge_width() -> float:
	var on_screen: float = 1.0
	if is_inside_tree():
		on_screen = maxf(0.01, get_viewport().get_final_transform().get_scale().y)
	var pixels: float = maxf(EDGE_MIN, roundf(EDGE_PX * on_screen))
	return pixels / on_screen


func _place_edge(edge: ColorRect, width: float) -> void:
	var bar: Control = edge.get_parent() as Control
	edge.position = -Vector2(width, width)
	edge.size = bar.size + Vector2(width, width) * 2.0


## The window changed: every crosshair edge is sized again.
func _size_edges() -> void:
	var width: float = edge_width()
	for edge: ColorRect in _edges:
		if is_instance_valid(edge):
			_place_edge(edge, width)


## The hit marker: four short ticks on the diagonals round the centre.
func _build_hit_marker() -> void:
	hit_marker = _sub_control("HitMarker")
	hit_marker.visible = false
	for i: int in 4:
		var angle: float = PI * 0.25 + PI * 0.5 * float(i)
		var tick := ColorRect.new()
		tick.name = "Tick%d" % i
		tick.color = ACTIVE_COLOUR
		tick.size = Vector2(HIT_TICK, RETICLE_THICK)
		tick.pivot_offset = tick.size * 0.5
		tick.rotation = angle
		tick.position = Vector2.from_angle(angle) * (HIT_GAP + HIT_TICK * 0.5) - tick.size * 0.5
		tick.mouse_filter = Control.MOUSE_FILTER_IGNORE
		hit_marker.add_child(tick)
		var edge := ColorRect.new()
		edge.name = "Edge"
		edge.color = BAR_EDGE
		edge.show_behind_parent = true
		edge.mouse_filter = Control.MOUSE_FILTER_IGNORE
		tick.add_child(edge)
		_edges.append(edge)
		_place_edge(edge, edge_width())


## True when a shot that hit `collider` hit something alive: a critter (or
## a part of one, such as the alligator's hitbox) or a player.
static func is_hit(collider: Object) -> bool:
	var node: Node = collider as Node
	var steps: int = 0
	while node != null and steps < 4:
		if node.is_in_group(&"critter") or node.is_in_group(&"player") or node is CharacterBody3D:
			return true
		node = node.get_parent()
		steps += 1
	return false


## Blinks the X over the crosshair for HIT_SECONDS (popping out a little
## unless motion or flashes are reduced).
func flash_hit() -> void:
	if hit_marker == null:
		return
	if _hit_tween != null and _hit_tween.is_valid():
		_hit_tween.kill()
	hit_marker.visible = true
	var calm: bool = Settings.reduced_motion() or Accessibility.flashes_reduced()
	hit_marker.scale = Vector2.ONE * (1.0 if calm else HIT_FROM)
	_hit_tween = hit_marker.create_tween()
	if not calm:
		_hit_tween.tween_property(hit_marker, ^"scale", Vector2.ONE, HIT_SECONDS * 0.6) \
			.set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	_hit_tween.tween_interval(HIT_SECONDS if calm else HIT_SECONDS * 0.4)
	_hit_tween.tween_callback(func() -> void: hit_marker.visible = false)


func _sub_control(node_name: String) -> Control:
	var part := Control.new()
	part.name = node_name
	part.mouse_filter = Control.MOUSE_FILTER_IGNORE
	crosshair.add_child(part)
	return part


## Swaps the plain cross for the gun sight while a gun is in hand, and
## settles the sight's spread.
func _process(delta: float) -> void:
	var gun: Node = null
	var player: Node = get_parent()
	if player != null:
		var held: Variant = player.get(&"held_tool")
		if is_instance_valid(held) and held is Node and (held as Node).is_in_group(&"gun"):
			gun = held as Node
	if gun != _gun:
		_set_gun(gun)
	_update_ammo(gun)
	_refresh_hint()
	if _spread > 0.0:
		_spread = move_toward(_spread, 0.0, RETICLE_SETTLE * delta)
		_layout_sight()


func _set_gun(gun: Node) -> void:
	if is_instance_valid(_gun) and _gun.is_connected(&"fired", _on_gun_fired):
		_gun.disconnect(&"fired", _on_gun_fired)
	_gun = gun
	if _gun != null and _gun.has_signal(&"fired"):
		_gun.connect(&"fired", _on_gun_fired)
	_spread = 0.0
	_layout_sight()
	gun_sight.visible = _gun != null
	_plain.visible = _gun == null


func _on_gun_fired(_point: Vector3, collider: Object) -> void:
	_spread = minf(_spread + RETICLE_KICK, RETICLE_MAX)
	_layout_sight()
	if is_hit(collider):
		flash_hit()


## Left, right, top, bottom ticks RETICLE_GAP + _spread px from the centre.
func _layout_sight() -> void:
	var reach: float = RETICLE_GAP + _spread + RETICLE_TICK * 0.5
	var at: Array[Vector2] = [Vector2(-reach, 0.0), Vector2(reach, 0.0), Vector2(0.0, -reach), Vector2(0.0, reach)]
	for i: int in _ticks.size():
		_ticks[i].position = at[i] - _ticks[i].size * 0.5


## A HUD label in one of the theme's HUD styles. Its size is set as an
## override so the Accessibility text size scales it.
func _make_label(
	node_name: String,
	align: HorizontalAlignment,
	style: StringName = &"HudLabel",
	size_at_1080: int = UiStyle.TEXT_BODY
) -> Label:
	var label := Label.new()
	label.name = node_name
	label.theme_type_variation = style
	label.horizontal_alignment = align
	label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	label.mouse_filter = Control.MOUSE_FILTER_IGNORE
	label.auto_translate_mode = Node.AUTO_TRANSLATE_MODE_DISABLED
	label.add_theme_font_size_override("font_size", maxi(UiStyle.px(size_at_1080), UiStyle.min_text_px()))
	return label


## Top left: the switch counter (levels with switches) over the job bar: a
## lawn doodle, the bar and the percent, on one paper sticker leaning a
## little (CARD_TILT), the wallet top right leaning the other way.
func _build_top_left(root: Control) -> void:
	var column := VBoxContainer.new()
	column.name = "TopLeft"
	column.mouse_filter = Control.MOUSE_FILTER_IGNORE
	column.set_anchors_and_offsets_preset(Control.PRESET_TOP_LEFT)
	column.offset_left = UiStyle.px(MARGIN)
	column.offset_top = UiStyle.px(MARGIN)
	column.add_theme_constant_override(&"separation", UiStyle.px(10))
	root.add_child(column)
	counter = _make_label("Counter", HORIZONTAL_ALIGNMENT_LEFT, &"HudChip")
	counter.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	column.add_child(counter)

	job_card = PanelContainer.new()
	job_card.name = "JobCard"
	job_card.theme_type_variation = &"HudPanel"
	job_card.mouse_filter = Control.MOUSE_FILTER_IGNORE
	job_card.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	job_card.rotation = deg_to_rad(CARD_TILT)
	job_card.resized.connect(func() -> void: job_card.pivot_offset = job_card.size * 0.5)
	column.add_child(job_card)
	var head := HBoxContainer.new()
	head.name = "Head"
	head.add_theme_constant_override(&"separation", UiStyle.px(14))
	job_card.add_child(head)
	var icon := TextureRect.new()
	icon.name = "YardIcon"
	icon.texture = MessIcons.texture("lawn")
	icon.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	icon.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	icon.custom_minimum_size = Vector2(UiStyle.px(YARD_ICON), UiStyle.px(YARD_ICON))
	icon.mouse_filter = Control.MOUSE_FILTER_IGNORE
	head.add_child(icon)
	# "Yard fixed" stays as words for screen readers, never drawn.
	yard = _make_label("YardFixed", HORIZONTAL_ALIGNMENT_LEFT, &"HudDim", UiStyle.TEXT_MIN)
	yard.visible = false
	head.add_child(yard)
	yard_bar = _bar("YardBar", YARD_BAR)
	head.add_child(yard_bar)
	yard_percent = _make_label("YardPercent", HORIZONTAL_ALIGNMENT_RIGHT, &"HudLabel", YardTheme.TEXT_HUD_BIG - 6)
	yard_percent.custom_minimum_size.x = UiStyle.px(76)
	head.add_child(_hold(yard_percent))


## Top right: the wallet, a gold sticker, in a progression career.
func _build_top_right(root: Control) -> void:
	money_label = _make_label("Money", HORIZONTAL_ALIGNMENT_RIGHT, &"MoneyChip", YardTheme.TEXT_HUD_BIG - 4)
	money_label.set_anchors_and_offsets_preset(Control.PRESET_TOP_RIGHT)
	money_label.grow_horizontal = Control.GROW_DIRECTION_BEGIN
	money_label.offset_right = -UiStyle.px(MARGIN)
	money_label.offset_top = UiStyle.px(MARGIN)
	money_label.rotation = deg_to_rad(2.0)
	money_label.resized.connect(func() -> void: money_label.pivot_offset = money_label.size * 0.5)
	root.add_child(money_label)
	var profile: Node = get_node_or_null(^"/root/Profile")
	if profile != null and profile.has_signal(&"changed"):
		profile.connect(&"changed", _on_money_changed)
	_on_money_changed()


## "$640" while a progression career runs here; hidden otherwise. Once the
## job is finished the wallet keeps showing the old money until the win
## screen's total lands (_land_wallet counts it up).
func _on_money_changed() -> void:
	if money_label == null:
		return
	var career: Node = get_node_or_null(^"/root/Career")
	var profile: Node = get_node_or_null(^"/root/Profile")
	var shown: bool = career != null and profile != null and bool(career.call(&"progression"))
	money_label.visible = shown
	if not shown:
		return
	var money: int = int(profile.get(&"money"))
	var paying: bool = not _wallet_landed and _wallet_shown >= 0 and money > _wallet_shown \
		and is_instance_valid(_job) and bool(_job.call(&"is_completed"))
	if paying:
		return
	_wallet_shown = money
	money_label.text = "$%d" % money


## Bottom centre, stacked upwards: the fullness chip; the hidden plain-text
## hint.
func _build_bottom(root: Control) -> void:
	var stack := VBoxContainer.new()
	stack.name = "BottomStack"
	stack.mouse_filter = Control.MOUSE_FILTER_IGNORE
	stack.alignment = BoxContainer.ALIGNMENT_END
	stack.set_anchors_and_offsets_preset(Control.PRESET_CENTER_BOTTOM)
	stack.grow_horizontal = Control.GROW_DIRECTION_BOTH
	stack.grow_vertical = Control.GROW_DIRECTION_BEGIN
	stack.offset_bottom = -UiStyle.px(MARGIN)
	stack.add_theme_constant_override(&"separation", UiStyle.px(10))
	root.add_child(stack)
	# Notes go to the one toast line; the label keeps the last one's words.
	note_label = _make_label("Note", HORIZONTAL_ALIGNMENT_CENTER, &"Toast")
	note_label.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
	note_label.visible = false
	stack.add_child(note_label)
	fullness_label = _make_label("Fullness", HORIZONTAL_ALIGNMENT_CENTER, &"HudChip")
	fullness_label.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
	fullness_label.visible = false
	stack.add_child(fullness_label)
	# The plain-text hint: never drawn (screen readers and tests read it).
	hint = _make_label("Hint", HORIZONTAL_ALIGNMENT_CENTER)
	hint.self_modulate = Color(1, 1, 1, 0)
	hint.set_anchors_and_offsets_preset(Control.PRESET_CENTER_BOTTOM)
	hint.grow_horizontal = Control.GROW_DIRECTION_BOTH
	hint.grow_vertical = Control.GROW_DIRECTION_BEGIN
	hint.offset_bottom = -UiStyle.px(MARGIN + 12)
	hint.visible = false
	root.add_child(hint)


## Context button, secondary key hints and ammo stack above the corner inset.
func _build_prompt(root: Control) -> void:
	var holder := VBoxContainer.new()
	holder.name = "PromptHolder"
	holder.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root.add_child(holder)
	holder.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_RIGHT)
	holder.anchor_left = PROMPT_START
	holder.grow_horizontal = Control.GROW_DIRECTION_BEGIN
	holder.grow_vertical = Control.GROW_DIRECTION_BEGIN
	holder.offset_right = -UiStyle.px(MARGIN)
	holder.offset_bottom = -UiStyle.px(MARGIN)
	holder.alignment = BoxContainer.ALIGNMENT_END
	holder.add_theme_constant_override(&"separation", UiStyle.px(6))
	prompt = HBoxContainer.new()
	prompt.name = "Prompt"
	prompt.size_flags_horizontal = Control.SIZE_SHRINK_END
	prompt.mouse_filter = Control.MOUSE_FILTER_IGNORE
	prompt.add_theme_constant_override(&"separation", UiStyle.px(10))
	prompt.visible = false
	holder.add_child(prompt)
	var cap := PanelContainer.new()
	cap.name = "Keycap"
	cap.theme_type_variation = &"Keycap"
	cap.mouse_filter = Control.MOUSE_FILTER_IGNORE
	cap.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	prompt.add_child(cap)
	prompt_key = _make_label("Key", HORIZONTAL_ALIGNMENT_CENTER, &"KeycapLabel", YardTheme.TEXT_KEY)
	prompt_key.custom_minimum_size = Vector2(UiStyle.px(28), UiStyle.px(36))
	cap.add_child(prompt_key)
	prompt_glyph = InputGlyph.new()
	prompt_glyph.name = "Glyph"
	prompt_glyph.custom_minimum_size = Vector2(UiStyle.px(GLYPH_SIDE), UiStyle.px(GLYPH_SIDE))
	prompt_glyph.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	prompt_glyph.visible = false
	prompt.add_child(prompt_glyph)
	prompt.move_child(prompt_glyph, 0)
	prompt_verb = _make_label("Verb", HORIZONTAL_ALIGNMENT_LEFT, &"PromptLabel", 30)
	prompt.add_child(prompt_verb)
	prompt_empty = HBoxContainer.new()
	prompt_empty.name = "Empty"
	prompt_empty.mouse_filter = Control.MOUSE_FILTER_IGNORE
	prompt_empty.add_theme_constant_override(&"separation", UiStyle.px(6))
	prompt_empty.visible = false
	var can: Control = FuelCanIcon.new()
	can.name = "FuelCan"
	can.custom_minimum_size = Vector2(UiStyle.px(30), UiStyle.px(36))
	can.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	prompt_empty.add_child(can)
	var empty_words: Label = _make_label("Words", HORIZONTAL_ALIGNMENT_LEFT, &"LockedWords", 28)
	empty_words.text = tr("Empty")
	prompt_empty.add_child(empty_words)
	prompt.add_child(prompt_empty)
	hint_line = _make_label("HintLine", HORIZONTAL_ALIGNMENT_RIGHT, &"HintLine", UiStyle.TEXT_MIN)
	hint_line.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	hint_line.visible = false
	holder.add_child(hint_line)
	ammo_label = _make_label("Ammo", HORIZONTAL_ALIGNMENT_RIGHT, &"HudChipBig", YardTheme.TEXT_HUD_BIG)
	ammo_label.size_flags_horizontal = Control.SIZE_SHRINK_END
	ammo_label.visible = false
	holder.add_child(ammo_label)


## True when the player turned on key hints (Settings access/show_hints).
static func hints_shown() -> bool:
	return bool(Settings.get_value(HINTS_SECTION, HINTS_KEY, false))


func _bar(node_name: String, size_at_1080: Vector2, style: StringName = &"HudBar") -> ProgressBar:
	var bar := ProgressBar.new()
	bar.name = node_name
	bar.theme_type_variation = style
	bar.show_percentage = false
	bar.mouse_filter = Control.MOUSE_FILTER_IGNORE
	bar.max_value = 100.0
	bar.custom_minimum_size = Vector2(UiStyle.px(size_at_1080.x), UiStyle.px(size_at_1080.y))
	bar.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	return bar


## Hooks up to the level's JobMeter (group job_meter) once it exists.
func _find_job() -> void:
	if is_instance_valid(_job):
		return
	_job = get_tree().get_first_node_in_group(&"job_meter")
	if _job != null:
		_job.connect(&"total_changed", _on_job_total)
		if _job.has_signal(&"task_completed"):
			_job.connect(&"task_completed", _on_task_completed)
		if _job.has_signal(&"job_completed"):
			_job.connect(&"job_completed", _on_job_done)
	_on_job_changed()


## "Lawn 87%": a task's display name and its whole percent, rounded down.
func _task_text(task: Dictionary) -> String:
	var key: String = String(task.get("name", ""))
	return tr("%s %d%%") % [tr(String(TASK_NAMES.get(key, key))), floori(float(task.get("percent", 0.0)))]


func _on_job_total(_percent: float) -> void:
	_on_job_changed()


## Shows whole percents rounded down, so 100% means every cell is done.
## The bar slides there (BAR_SLIDE s); passing a quarter mark pops the
## percent with a soft tick.
func _on_job_changed() -> void:
	var job: Node = _job if is_instance_valid(_job) else null
	job_card.visible = job != null
	if job == null:
		return
	var total: int = floori(float(job.call(&"total")))
	yard.text = tr("Yard fixed")
	yard_percent.text = tr("%d%%") % total
	yard_bar.theme_type_variation = &"HudBarDone" if total >= 100 else &"HudBar"
	var before: int = _shown_total
	_shown_total = total
	if before < 0 or Settings.reduced_motion() or not is_inside_tree():
		yard_bar.value = total
	else:
		if _bar_tween != null and _bar_tween.is_valid():
			_bar_tween.kill()
		_bar_tween = yard_bar.create_tween()
		_bar_tween.tween_property(yard_bar, ^"value", float(total), BAR_SLIDE) \
			.set_trans(Tween.TRANS_SINE).set_ease(Tween.EASE_OUT)
	if before < 0 or total <= before or bool(job.call(&"is_completed")):
		return
	for mark: int in BAR_MARKS:
		if before < mark and total >= mark:
			pop_percent(MARK_POP)
			_play(TICK_SOUND, -14.0, 1.0)
			return


## A task finished (JobMeter.task_completed, on every player): "Hedge
## done!" on the toast line, a chime and a bigger pop of the percent.
func _on_task_completed(task_name: String) -> void:
	show_note(tr("%s done!") % tr(String(TASK_NAMES.get(task_name, task_name))), 2.0)
	_play(PART_DONE_SOUND, -6.0, 1.0, &"part_done")
	pop_percent(TASK_POP)


## The percent pops to `amount` and settles (nothing with reduced motion).
func pop_percent(amount: float) -> void:
	if yard_percent == null or Settings.reduced_motion() or not is_inside_tree():
		return
	if _pop_tween != null and _pop_tween.is_valid():
		_pop_tween.kill()
	yard_percent.scale = Vector2.ONE * amount
	_pop_tween = yard_percent.create_tween()
	_pop_tween.tween_property(yard_percent, ^"scale", Vector2.ONE, 0.18) \
		.set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)


## The job is done (every player): the yard-done sting and a big tilted
## DONE! sticker stamped over the screen (and the replay starting under it).
func _on_job_done(_result: Dictionary) -> void:
	_play(YARD_DONE_SOUND, -3.0, 1.0, &"yard_done")
	stamp_done()


## Stamps the DONE! sticker in the middle of the screen on its own layer
## (over the replay): in from DONE_FROM with an overshoot, held, then faded.
## Reduced motion: it just shows and fades. It never takes input.
func stamp_done() -> CanvasLayer:
	if done_layer != null and is_instance_valid(done_layer):
		done_layer.queue_free()
	done_layer = CanvasLayer.new()
	done_layer.name = "DoneStamp"
	done_layer.layer = 21
	add_child(done_layer)
	var holder := Control.new()
	holder.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	holder.mouse_filter = Control.MOUSE_FILTER_IGNORE
	done_layer.add_child(holder)
	var sticker := Label.new()
	sticker.name = "Done"
	sticker.text = tr("DONE!")
	sticker.theme_type_variation = &"StickerLabel"
	sticker.auto_translate_mode = Node.AUTO_TRANSLATE_MODE_DISABLED
	sticker.mouse_filter = Control.MOUSE_FILTER_IGNORE
	sticker.add_theme_font_size_override(&"font_size", UiStyle.px(DONE_TEXT))
	holder.add_child(sticker)
	sticker.set_anchors_and_offsets_preset(Control.PRESET_CENTER)
	sticker.grow_horizontal = Control.GROW_DIRECTION_BOTH
	sticker.grow_vertical = Control.GROW_DIRECTION_BOTH
	sticker.rotation = deg_to_rad(DONE_TILT)
	sticker.pivot_offset = sticker.get_combined_minimum_size() * 0.5
	sticker.resized.connect(func() -> void: sticker.pivot_offset = sticker.size * 0.5)
	var tween: Tween = done_layer.create_tween()
	if not Settings.reduced_motion():
		sticker.scale = Vector2.ONE * DONE_FROM
		tween.tween_property(sticker, ^"scale", Vector2.ONE, DONE_IN) \
			.set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	tween.tween_interval(DONE_HOLD)
	tween.tween_property(sticker, ^"modulate:a", 0.0, 0.25)
	tween.tween_callback(done_layer.queue_free)
	return done_layer


## Plays `path` once on the UI bus through UiSounds (nothing without it).
func _play(path: String, volume_db: float, pitch: float, key: StringName = &"") -> void:
	var sounds: Node = get_node_or_null(^"/root/UiSounds")
	if sounds != null and sounds.has_method(&"play_once"):
		sounds.call(&"play_once", path, volume_db, pitch, key)


## A row of three cells per task in `grid` (name, bar, percent), made once
## and then updated. A finished task's bar turns sand.
func _fill_task_cells(grid: GridContainer, tasks: Array, bar_style: StringName, text_style: StringName) -> void:
	var cells: int = tasks.size() * 3
	if grid.get_child_count() != cells:
		for child: Node in grid.get_children():
			grid.remove_child(child)
			child.queue_free()
		for i: int in tasks.size():
			var name_label := _make_label("Task%d" % i, HORIZONTAL_ALIGNMENT_LEFT, text_style, 22)
			grid.add_child(name_label)
			grid.add_child(_bar("Task%dBar" % i, TASK_BAR, bar_style))
			var percent := _make_label("Task%dPercent" % i, HORIZONTAL_ALIGNMENT_RIGHT, &"RowLabel", 22)
			percent.custom_minimum_size.x = UiStyle.px(64)
			grid.add_child(percent)
	for i: int in tasks.size():
		var task: Dictionary = tasks[i]
		var key: String = String(task.get("name", ""))
		var percent: int = floori(float(task.get("percent", 0.0)))
		(grid.get_child(i * 3) as Label).text = tr(String(TASK_NAMES.get(key, key)))
		var bar := grid.get_child(i * 3 + 1) as ProgressBar
		bar.value = percent
		if bar_style == &"HudBar":
			bar.theme_type_variation = &"HudBarDone" if percent >= 100 else &"HudBar"
		(grid.get_child(i * 3 + 2) as Label).text = tr("%d%%") % percent


## "Full 50%", "Too full!", or "Resting 40%" while seated.
func _on_fullness_changed() -> void:
	if fullness_label == null:
		return
	var text: String = ""
	if is_instance_valid(_fullness):
		var percent: int = ceili(float(_fullness.get(&"value")))
		if bool(_fullness.call(&"is_seated")):
			text = tr("Resting %d%%") % percent
		elif bool(_fullness.call(&"is_full")):
			text = tr("Too full!")
		elif percent > 0:
			text = tr("Full %d%%") % percent
	if fullness_label.text != text:
		fullness_label.text = text
	fullness_label.visible = text != ""


## Full or seated changed: the line and the interact prompt both follow.
func _on_fullness_state() -> void:
	_on_fullness_changed()
	_on_target_changed(_target)


func _on_device_changed(_using_pad: bool) -> void:
	_on_target_changed(_target)


func _on_target_changed(target: Node) -> void:
	_target = target if is_instance_valid(target) else null
	for bar: ColorRect in _bars:
		if hit_marker == null or not hit_marker.is_ancestor_of(bar):
			bar.color = IDLE_COLOUR if _target == null else ACTIVE_COLOUR
	# A shape cue too, not colour alone: the cross grows a little, at once.
	if _plain != null:
		_plain.scale = Vector2.ONE * (TARGET_SCALE if _target != null else 1.0)
	_refresh_hint()


## The rounds of a held gun with ammo_text(), bottom right; a brick chip
## when it is out (the [R] Reload keycap says what to do, not colour alone).
func _update_ammo(gun: Node) -> void:
	var text: String = ""
	if gun != null and gun.has_method(&"ammo_text"):
		text = String(gun.call(&"ammo_text"))
	if ammo_label.text != text:
		ammo_label.text = text
	var empty: bool = gun != null and "ammo" in gun and int(gun.get(&"ammo")) <= 0
	var look: StringName = &"HudChipEmpty" if empty else &"HudChipBig"
	if ammo_label.theme_type_variation != look:
		ammo_label.theme_type_variation = look
	ammo_label.visible = text != "" and _root.visible and not win_panel.visible


## Sets the hint for this frame: the seated line, what the held thing does
## (held_hint) or what interact does with the target in view. The whole
## hint shows only as the small line, with show_hints on; the corner
## prompt shows the target's key and a word or two. With hints off
## the line still carries a target's second key when it asks for that
## (`alt_always`, e.g. a pawn hook's "Hold: Sell $40"): the keycap can't.
func _refresh_hint() -> void:
	if hint == null:
		return
	var text: String = _hint_text()
	if hint.text != text:
		hint.text = text
	hint.visible = text != ""
	var line: String = text if hints_shown() else _always_alt()
	if hint_line.text != line:
		hint_line.text = line
	hint_line.visible = line != "" and crosshair.visible
	_refresh_prompt()


## The target's second key words when it shows them even with hints off
## (its `alt_always` is true), else "". Only with empty hands, nothing else
## on screen in the way.
func _always_alt() -> String:
	var target: Node = _target if is_instance_valid(_target) else null
	if target == null or target.get(&"alt_always") != true or not target.has_method(&"alt_prompt"):
		return ""
	if held_hint() != "" or waiting_for_replay() or (win_panel != null and win_panel.visible):
		return ""
	if is_instance_valid(_fullness) and bool(_fullness.call(&"is_seated")):
		return ""
	var alt: Array = target.call(&"alt_prompt")
	return String(alt[1]) if alt.size() == 2 else ""


## The keycap prompt: what interact does with the target in view (or Get up
## on a chair), shortened to a word or two. With a tool in the hands: [R]
## Reload for a gun that wants it, else what use_tool does with the tool now
## (its use_prompt(), shortened; nothing when that is empty).
func _refresh_prompt() -> void:
	var action: StringName = &"interact"
	var verb: String = ""
	var locked: bool = false
	var dry: bool = false
	var target: Node = _target if is_instance_valid(_target) else null
	var seated: bool = is_instance_valid(_fullness) and bool(_fullness.call(&"is_seated"))
	var player: Node = get_parent()
	var down: bool = player != null and &"dead" in player and bool(player.get(&"dead"))
	var busy: bool = (win_panel != null and win_panel.visible) or waiting_for_replay() or not crosshair.visible or down
	if busy:
		verb = ""
	elif seated:
		verb = tr("Get up") if not bool(_fullness.call(&"is_full")) else ""
	elif held_tool() != null:
		var tool: Node = held_tool()
		var own_interact: String = String(tool.call(&"interact_verb")) if tool.has_method(&"interact_verb") else ""
		dry = tank_dry(tool)
		if own_interact != "":
			verb = own_interact
		elif tool.has_method(&"wants_reload") and bool(tool.call(&"wants_reload")):
			action = &"reload"
			verb = tr("Reload")
		elif tool.has_method(&"use_prompt"):
			action = &"use_tool"
			verb = use_verb(String(tool.call(&"use_prompt")))
	elif target != null:
		verb = tr("Use")
		if target.has_method(&"prompt"):
			verb = String(target.call(&"prompt"))
		var lock: String = Career.lock_text(target)
		if lock != "":
			verb = lock
			locked = true
		var own: String = String(target.call(&"short_prompt")) if target.has_method(&"short_prompt") else ""
		verb = own if own != "" and not locked else short_verb(verb)
		dry = not locked and tank_dry(target)
	elif player != null:
		var hand: Node = player.get_node_or_null(^"HandItem")
		if hand != null and bool(hand.call(&"can_throw_cigarette")):
			action = &"reload"
			verb = tr("Throw cigarette")
	var key: String = _action_key(action)
	var shown: bool = verb != "" and key != ""
	if prompt.visible != shown:
		prompt.visible = shown
		if shown and get_node_or_null(^"/root/YardUi") != null:
			prompt.pivot_offset = prompt.size * 0.5
			YardUi.appear(prompt, 0.85)
	if not shown:
		return
	if prompt_key.text != key:
		prompt_key.text = key
	_show_glyph(action)
	if prompt_verb.text != verb:
		prompt_verb.text = verb
	prompt_verb.theme_type_variation = &"LockedWords" if locked else &"PromptLabel"
	# A dry tank: the fuel-can tag, in place of the start word ("Empty").
	prompt_empty.visible = dry
	prompt_verb.visible = not (dry and verb == tr("Empty"))


## True when `node` is a gas machine whose tank is dry (its fuel_empty()).
static func tank_dry(node: Node) -> bool:
	return node != null and node.has_method(&"fuel_empty") and bool(node.call(&"fuel_empty"))


## A pad button, stick or mouse button prompt is drawn (prompt_glyph); a key
## stays the paper keycap's text.
func _show_glyph(action: StringName) -> void:
	var controller: Node = get_node_or_null(^"/root/Controller")
	var event: InputEvent = null
	if controller != null and controller.has_method(&"prompt_event"):
		event = controller.call(&"prompt_event", action) as InputEvent
	var drawn: bool = event != null and InputGlyph.draws(event)
	prompt_glyph.visible = drawn
	(prompt_key.get_parent() as Control).visible = not drawn
	if drawn:
		prompt_glyph.call(&"show_event", event, String(controller.call(&"pad_layout")))
		prompt_glyph.accessibility_name = prompt_key.text


## The tool in the player's hands, or null.
func held_tool() -> Node:
	var player: Node = get_parent()
	var held: Variant = player.get(&"held_tool") if player != null else null
	if held is Node and is_instance_valid(held):
		return held as Node
	return null


## A held tool's use_prompt() cut to a word or two: "Hold: Fire" -> "Fire",
## "Hold and move up and down: Saw off the branch" -> "Saw", "Set it down to
## push" -> "Set down", "Pull the cord" -> "Pull".
static func use_verb(text: String) -> String:
	var plain: String = text.strip_edges()
	var colon: int = plain.find(":")
	if colon > 0:
		var lead: String = plain.substr(0, colon).to_lower()
		if lead.begins_with("hold") or lead == "tap":
			plain = plain.substr(colon + 1).strip_edges()
	return short_verb(plain)


## A prompt cut to its verb: "Pick up the rake" -> "Pick up", "Buy Scythe —
## $150" -> "Buy $150", "Locked $350" stays, "Call HEADS — stake $10, win
## double" -> "Call heads". A price in the words comes along.
static func short_verb(text: String) -> String:
	var plain: String = text.strip_edges()
	if plain == "":
		return ""
	var price: String = ""
	var dollar: int = plain.find("$")
	if dollar >= 0:
		var end: int = dollar + 1
		while end < plain.length() and (plain[end].is_valid_int() or plain[end] == ","):
			end += 1
		if end > dollar + 1:
			price = plain.substr(dollar, end - dollar)
	# "Bucket hat — tap: wear · hold: sell for $40": the tap verb leads.
	var tap: int = plain.find("tap: ")
	if tap >= 0:
		plain = plain.substr(tap + 5)
		price = ""
	var head: String = plain.get_slice("—", 0).get_slice("(", 0).get_slice(":", 0).get_slice("·", 0).strip_edges()
	var words: PackedStringArray = head.split(" ", false)
	if words.is_empty():
		return price
	var out: String = words[0]
	if words.size() > 1:
		var second: String = words[1]
		if second.to_lower() in PARTICLES or out.to_lower() == "call":
			out += " " + second.to_lower()
		elif second.to_lower() in ["it", "them"] and words.size() > 2 and words[2].to_lower() in PARTICLES:
			# "Set it down" -> "Set down".
			out += " " + words[2].to_lower()
	if price != "" and not out.contains("$"):
		out += " " + price
	return out


func _hint_text() -> String:
	var target: Node = _target if is_instance_valid(_target) else null
	var seated: bool = is_instance_valid(_fullness) and bool(_fullness.call(&"is_seated"))
	if seated and not bool(_fullness.call(&"is_full")) and not (win_panel != null and win_panel.visible):
		# On a chair you stay put until you get up yourself.
		return _keyed(&"interact", tr("Get up"))
	if seated or (win_panel != null and win_panel.visible) or waiting_for_replay():
		return ""
	var held: String = held_hint()
	if held != "":
		return held
	var parts: PackedStringArray = []
	_add_hand_use(parts)
	if target == null:
		_add_hand_drop(parts)
		return tr("  ·  ").join(parts)
	var verb: String = tr("Use")
	if target.has_method(&"prompt"):
		verb = String(target.call(&"prompt"))
	var locked: String = Career.lock_text(target)
	if locked != "":
		verb = locked
	if verb != "":
		parts.append(_keyed(&"interact", verb))
	if target.has_method(&"alt_prompt"):
		# A second key, e.g. jump to climb a leaned ladder.
		var alt: Array = target.call(&"alt_prompt")
		if alt.size() == 2:
			parts.append(_keyed(StringName(alt[0]), String(alt[1])))
	return tr("  ·  ").join(parts)


## While a tool is held: what use_tool does with it (its use_prompt()), the
## reload key for a gun with rounds spent, and what interact does (its
## prompt(): interact goes to the held tool, never to the target in view).
## Looking at a ladder you could climb, says to put the tool down first.
## "" with no tool in the hands.
func held_hint() -> String:
	var player: Node = get_parent()
	var held: Variant = player.get(&"held_tool") if player != null else null
	if not (held is Node) or not is_instance_valid(held):
		return ""
	var tool: Node = held as Node
	var parts: PackedStringArray = []
	if tool.has_method(&"use_prompt"):
		var use: String = String(tool.call(&"use_prompt"))
		if use != "":
			parts.append(_keyed(&"use_tool", use))
	if tool.has_method(&"can_reload") and bool(tool.call(&"can_reload")):
		parts.append(_keyed(&"reload", tr("Reload")))
	if tool.has_method(&"prompt"):
		var verb: String = String(tool.call(&"prompt"))
		if verb != "":
			parts.append(_keyed(&"interact", verb))
	var target: Node = _target if is_instance_valid(_target) else null
	if (target != null and target.has_method(&"can_climb") and bool(target.call(&"can_climb"))
			and player.has_method(&"hands_full_text")):
		parts.append(_keyed(&"jump", String(player.call(&"hands_full_text"))))
	return tr("  ·  ").join(parts)


## A beer or cigarette in the hand: what use_tool does with it.
func _add_hand_use(parts: PackedStringArray) -> void:
	var hand: HandItemScript = HandItemScript.of(get_parent())
	if hand == null:
		return
	var use: String = ""
	match hand.holding():
		HandItemScript.BEER:
			use = tr("Sip") if hand.uses_left() > 0 else tr("Drop the can")
		HandItemScript.CIGARETTE:
			if hand.uses_left() <= 0:
				use = tr("Drop the butt")
			else:
				use = tr("Puff") if hand.is_lit() else tr("Light it")
	if use != "":
		parts.append(_keyed(&"use_tool", use))


## Interact on nothing: drops an empty can or a finished cigarette, puts the
## mic back; a beer or cigarette still going stays in the hand.
func _add_hand_drop(parts: PackedStringArray) -> void:
	var hand: HandItemScript = HandItemScript.of(get_parent())
	if hand == null:
		return
	match hand.holding():
		HandItemScript.MIC:
			parts.append(_keyed(&"interact", tr("Put the mic back")))
		HandItemScript.BEER:
			if hand.is_empty():
				parts.append(_keyed(&"interact", tr("Drop the can")))
		HandItemScript.CIGARETTE:
			if hand.is_empty():
				parts.append(_keyed(&"interact", tr("Drop the butt")))


## "E: Pick up the rake": the key bound to `action`, then `text`.
func _keyed(action: StringName, text: String) -> String:
	var key: String = _action_key(action)
	if key == "":
		return text
	return tr("%s: %s") % [key, text]


func _interact_key() -> String:
	return _action_key(&"interact")


func _action_key(action: StringName) -> String:
	return HeldTool.action_key(self, action)


func _on_score_changed(value: int) -> void:
	_score = value
	var level: Node = Game.current_level()
	var total: int = 0
	if level != null and level.has_method(&"switch_total"):
		total = int(level.call(&"switch_total"))
	counter.visible = total > 0
	counter.text = tr("Switches on: %d of %d") % [value, total]
