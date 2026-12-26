# Usage: blender -b --factory-startup -P animate/add-sound.py -- <clip.mp4> <landings.csv> <out.mp4>
# Gives a finished clip new click sounds, from its list of landings.
import bpy, sys, os, csv
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import clicks
clip, landings, out = map(os.path.abspath, sys.argv[-3:]); scene = bpy.context.scene; r = scene.render; r.fps = 30; r.resolution_x, r.resolution_y = 1920, 1080
strips = scene.sequence_editor_create().sequences; end = strips.new_movie('Clip', clip, 1, 1).frame_final_duration; scene.frame_start, scene.frame_end = 1, end
used = clicks.write([dict(l, time=float(l['time'])) for l in csv.DictReader(open(landings, encoding='utf8'))], end / 30, out[:-4] + '-clicks.wav')
print('USED', used, 'frames', end); strips.new_sound('Clicks', out[:-4] + '-clicks.wav', 2, 1)
scene.view_settings.view_transform = 'Standard'; r.image_settings.file_format = 'FFMPEG'; r.ffmpeg.format = 'MPEG4'; r.ffmpeg.codec = 'H264'; r.ffmpeg.constant_rate_factor = 'PERC_LOSSLESS'
r.ffmpeg.gopsize = 24; r.ffmpeg.audio_codec = 'AAC'; r.ffmpeg.audio_bitrate = 192; r.filepath = out; bpy.ops.render.render(animation=True)
