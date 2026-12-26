# Usage: blender -b <booklet>.blend -P animate/render-frames.py -- <frames folder> <part>/<parts> <pause file>
# Renders its share of the frames of a scene that build-animation.py --real --blend saved. Frames that are there already are
# left alone, and it stops after the current frame as soon as the pause file exists. Started by render-full.mjs.
import bpy, sys, os, ctypes
folder, share, pause = sys.argv[sys.argv.index('--') + 1:]; part, parts = map(int, share.split('/')); folder = os.path.abspath(folder)
if os.name == 'nt': ctypes.windll.kernel32.SetThreadExecutionState(0x80000001)   # the PC stays awake while this runs
scene = bpy.context.scene; r = scene.render; end = scene.frame_end
prefs = bpy.context.preferences.addons['cycles'].preferences; prefs.compute_device_type = 'OPTIX'; prefs.get_devices()
for d in prefs.devices: d.use = d.type == 'OPTIX'
r.use_motion_blur = True; r.motion_blur_shutter = .35; r.image_settings.file_format = 'JPEG'; r.image_settings.quality = 95
for f in range(1 + end * (part - 1) // parts, end * part // parts + 1):
    if os.path.exists(pause): print('PAUSED'); break
    done = os.path.join(folder, f'{f:04}.jpg')
    if os.path.exists(done): continue
    scene.frame_set(f); r.filepath = os.path.join(folder, f'busy-{part}.jpg'); bpy.ops.render.render(write_still=True)
    os.replace(r.filepath, done)   # so a frame is there whole or not at all
