# Usage: blender -b --factory-startup -P animate/join-full.py -- <folder of the full render> <out.mp4> [first last]
# Joins the frames of all booklets into one video, with the step numbers and the clicks. first and last: only those frames.
import bpy, sys, os, csv, json, glob
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import clicks
FPS = 30; args = sys.argv[sys.argv.index('--') + 1:]; folder, out = map(os.path.abspath, args[:2]); name = out[:-4]
scene = bpy.context.scene; r = scene.render; r.fps = FPS; r.resolution_x, r.resolution_y, r.resolution_percentage = 1920, 1080, 100
strips = scene.sequence_editor_create().sequences; done = 0; landings = []
for path in sorted(glob.glob(os.path.join(folder, '*.json'))):
    book = json.load(open(path, encoding='utf8')); pictures = path[:-5]; n = book['frames']
    missing = [f for f in range(1, n + 1) if not os.path.exists(os.path.join(pictures, f'{f:04}.jpg'))]
    if missing: raise SystemExit(f'{book["booklet"]}: {len(missing)} frames are not rendered yet, first {missing[0]}')
    strip = strips.new_image(book['booklet'], os.path.join(pictures, '0001.jpg'), 2, done + 1)
    for f in range(2, n + 1): strip.elements.append(f'{f:04}.jpg')
    strip.frame_final_duration = n
    for i, (step, start, end) in enumerate(book['steps']):
        start = 1 if i == 0 else start; end = n + 1 if i == len(book['steps']) - 1 else end
        t = strips.new_effect(f'{book["booklet"]} step {step}', 'TEXT', 3, done + start, frame_end=done + end); t.text = str(step); t.font_size = 90; t.color = (.09, .1, .12, 1); t.use_shadow = False
        t.use_outline = True; t.outline_color = (.85, .87, .9, 1); t.outline_width = .12   # readable in front of the model too
        t.location = (.045, .9); t.anchor_x = 'LEFT'; t.anchor_y = 'CENTER'
    landings += [dict(l, booklet=book['booklet'], frame=l['frame'] + done, time=round((l['frame'] + done - 1) / FPS, 3)) for l in book['landings']]
    print('BOOKLET', book['booklet'], 'from', f'{done / FPS // 60:.0f}:{done / FPS % 60:04.1f}', len(book['steps']), 'steps'); done += n
landings.sort(key=lambda l: l['frame'])
with open(name + '-landings.csv', 'w', newline='', encoding='utf8') as f:
    rows = csv.DictWriter(f, ['booklet', 'frame', 'time', 'step', 'piece', 'kind']); rows.writeheader(); rows.writerows(landings)
used = clicks.write(landings, done / FPS, name + '-clicks.wav'); print('CLICKS', len(used), 'FRAMES', done)
strips.new_sound('Clicks', name + '-clicks.wav', 1, 1)
scene.frame_start, scene.frame_end = (int(args[2]), int(args[3])) if len(args) > 3 else (1, done)
scene.view_settings.exposure = 0; scene.view_settings.view_transform = 'Standard'; scene.view_settings.look = 'None'
r.image_settings.file_format = 'FFMPEG'; r.ffmpeg.format = 'MPEG4'; r.ffmpeg.codec = 'H264'; r.ffmpeg.constant_rate_factor = 'HIGH'; r.ffmpeg.gopsize = 24
r.ffmpeg.audio_codec = 'AAC'; r.ffmpeg.audio_bitrate = 192; r.filepath = out; bpy.ops.render.render(animation=True)
