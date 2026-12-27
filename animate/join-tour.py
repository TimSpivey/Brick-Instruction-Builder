# Usage: blender -b --factory-startup -P animate/join-tour.py -- <tour folder> <out.mp4> [kbit/s] [--voice lines.json <folder with 01.wav, 02.wav, ...>]
# Joins the frames of the tour into one video with its clicks. With kbit/s: a small copy with that bitrate. With --voice: spoken lines too.
# The word sound instead of kbit/s makes only the sound.
import bpy, sys, os, csv, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import clicks, voice
FPS = 30; args = sys.argv[sys.argv.index('--') + 1:]; spoken = args[args.index('--voice') + 1:] if '--voice' in args else None; args = args[:args.index('--voice')] if spoken else args; folder, out = map(os.path.abspath, args[:2]); name = out[:-4]
tour = json.load(open(os.path.join(folder, 'tour.json'), encoding='utf8')); n = tour['frames']; frames = os.path.join(folder, 'frames')
missing = [f for f in range(1, n + 1) if not os.path.exists(os.path.join(frames, f'{f:04}.jpg'))]
if missing: raise SystemExit(f'{len(missing)} frames are not rendered yet, first {missing[0]}')
scene = bpy.context.scene; r = scene.render; r.fps = FPS; r.resolution_x, r.resolution_y, r.resolution_percentage = 1920, 1080, 100
strips = scene.sequence_editor_create().sequences
strip = strips.new_image('Tour', os.path.join(frames, '0001.jpg'), 1, 1)
for f in range(2, n + 1): strip.elements.append(f'{f:04}.jpg')
strip.frame_final_duration = n; scene.frame_start, scene.frame_end = 1, n
with open(name + '-landings.csv', 'w', newline='', encoding='utf8') as f:
    rows = csv.DictWriter(f, ['time', 'kind']); rows.writeheader(); rows.writerows(tour['landings'])
clicks.write(tour['landings'], n / FPS, name + '-clicks.wav')
if spoken: voice.add(*map(os.path.abspath, spoken[:2]), name + '-clicks.wav')
if 'sound' in args: raise SystemExit
strips.new_sound('Clicks', name + '-clicks.wav', 2, 1)
scene.view_settings.exposure = 0; scene.view_settings.view_transform = 'Standard'; scene.view_settings.look = 'None'
r.image_settings.file_format = 'FFMPEG'; v = r.ffmpeg; v.format = 'MPEG4'; v.codec = 'H264'; v.gopsize = 24; v.audio_codec = 'AAC'; v.audio_bitrate = 192
if len(args) > 2: v.constant_rate_factor = 'NONE'; v.ffmpeg_preset = 'BEST'; v.video_bitrate = int(args[2]); v.minrate = 0; v.maxrate = 2 * v.video_bitrate; v.buffersize = 4 * v.video_bitrate; v.gopsize = 120
else: v.constant_rate_factor = 'HIGH'
r.filepath = out; bpy.ops.render.render(animation=True)
