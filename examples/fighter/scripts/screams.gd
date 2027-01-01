extends Node
## One-shot voices, one player per character. Files are loaded at run time, so a missing,
## unimported or unusable file only leaves that voice silent.

const FILES = {"luna": "res://assets/luna_scream.mp3", "sora": "res://assets/sora_scream.mp3"}
const VOLUME_DB = -6.0  # Two full-scale voices together stay near full scale.

var players = {}

func build() -> void:
	for who in FILES:
		var path: String = FILES[who]
		if not ResourceLoader.exists(path):
			continue
		var stream: Resource = load(path)
		if not (stream is AudioStreamMP3):
			continue
		stream.loop = false
		var player = AudioStreamPlayer.new()
		player.stream = stream
		player.volume_db = VOLUME_DB
		add_child(player)
		players[who] = player

func play(who: String) -> void:
	if players.has(who):
		players[who].stream_paused = false
		players[who].play()

func set_paused(value: bool) -> void:
	for player in players.values():
		player.stream_paused = value

## Stops both voices and clears the paused state.
func stop() -> void:
	for player in players.values():
		player.stop()
		player.stream_paused = false
