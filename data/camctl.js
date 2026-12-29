/* camera-control media, written by the build script; do not edit by hand */
window.PWP_CAMCTL = {
 "w": 1024,
 "h": 512,
 "frames": 92,
 "fps": 10,
 "note": "Every video: the PwP outputs and the rendered point-cloud controls, 92 frames each, 1024x512 ERP, 10 fps, no retiming, no text. Posters are the first frame of each video.",
 "scenes": [
  {
   "id": "scene_01",
   "dataset": "Argoverse 2",
   "split": "held-out test",
   "w": 1024,
   "h": 512,
   "frames": 92,
   "fps": 10,
   "duration_s": 9.2,
   "capture_hz": 20,
   "clip_seconds": 4.6,
   "playback_speed": 0.5,
   "multi_trajectory": true,
   "shared_start": true,
   "observed": {
    "image": "img/anyview/argoverse2_01/input_all.jpg",
    "w": 1024,
    "h": 512,
    "label": "Observed at t = 0: camera pixels in the panorama (black: not given)"
   },
   "same_as": [
    {
     "section": "v2v",
     "id": "argoverse2_01",
     "trajectory": "recorded"
    }
   ],
   "trajectories": [
    {
     "id": "straight",
     "label": "Straight",
     "kind": "new",
     "kind_label": "new trajectory",
     "video": "videos/camctl/scene_01/straight.mp4",
     "poster": "img/camctl/scene_01/straight.jpg",
     "w": 1024,
     "h": 512,
     "frames": 92,
     "fps": 10,
     "bytes": 9604751,
     "control": "videos/camctl/scene_01/straight_control.mp4",
     "control_poster": "img/camctl/scene_01/straight_control.jpg",
     "control_bytes": 2085062,
     "motion": null
    },
    {
     "id": "left_turn",
     "label": "Left turn",
     "kind": "new",
     "kind_label": "new trajectory",
     "video": "videos/camctl/scene_01/left_turn.mp4",
     "poster": "img/camctl/scene_01/left_turn.jpg",
     "w": 1024,
     "h": 512,
     "frames": 92,
     "fps": 10,
     "bytes": 8047879,
     "control": "videos/camctl/scene_01/left_turn_control.mp4",
     "control_poster": "img/camctl/scene_01/left_turn_control.jpg",
     "control_bytes": 2920833,
     "motion": null
    },
    {
     "id": "recorded",
     "label": "Right turn",
     "kind": "recorded",
     "kind_label": "recorded trajectory",
     "video": "videos/anyview/argoverse2_01/all_cameras.mp4",
     "poster": "img/camctl/scene_01/recorded.jpg",
     "w": 1024,
     "h": 512,
     "frames": 92,
     "fps": 10,
     "bytes": 8294568,
     "control": "videos/camctl/scene_01/recorded_control.mp4",
     "control_poster": "img/camctl/scene_01/recorded_control.jpg",
     "control_bytes": 2722287,
     "motion": {
      "yaw_deg": -58.7,
      "distance_m": 12.1,
      "seconds": 4.6,
      "source": "recorded vehicle poses"
     }
    }
   ],
   "caption": "Argoverse 2, held-out test scene at an intersection. All three videos start from the same camera observation at t = 0. The recorded drive turns right (59° over 12 m); the other two are new trajectories. 92 frames per video, played at 10 fps; the recorded clip spans 4.6 s at 20 Hz, so playback is half speed."
  }
 ]
};
