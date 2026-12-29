/* camera-control stage data, written by the build script; do not edit by hand */
window.PWP_CAMCTL_STAGE = {
 "note": "Media of the scroll-driven run: the same files as data/camctl.js (PwP outputs and rendered point-cloud controls, 92 frames, 1024x512, 10 fps, no retiming, no text). slices = outlines of the t = 0 camera observation (ERP pixels, 1024 x 512, un-eroded), seams = camera boundaries between neighbouring slices.",
 "w": 1024,
 "h": 512,
 "frames": 92,
 "fps": 10,
 "scenes": {
  "scene_01": {
   "slices": [
    {
     "d": "M15 189 L15 298 L64 303 L93 309 L100 309 L103 311 L109 311 L120 314 L124 317 L124 321 L135 320 L135 189 L92 185 L58 185 Z",
     "x0": 15,
     "x1": 136,
     "y0": 185,
     "y1": 322,
     "lon0": -174.73,
     "lon1": -132.19,
     "lat0": -23.2,
     "lat1": 24.96
    },
    {
     "d": "M168 198 L168 328 L213 333 L260 332 L288 328 L288 198 L243 194 L195 195 Z",
     "x0": 168,
     "x1": 289,
     "y0": 194,
     "y1": 334,
     "lon0": -120.94,
     "lon1": -78.4,
     "lat0": -27.42,
     "lat1": 21.8
    },
    {
     "d": "M324 198 L324 329 L359 333 L410 333 L439 330 L440 199 L405 195 L356 195 Z",
     "x0": 324,
     "x1": 441,
     "y0": 195,
     "y1": 334,
     "lon0": -66.09,
     "lon1": -24.96,
     "lat0": -27.42,
     "lat1": 21.45
    },
    {
     "d": "M475 173 L475 322 L545 322 L545 173 L523 171 L495 171 Z",
     "x0": 475,
     "x1": 546,
     "y0": 171,
     "y1": 323,
     "lon0": -13.01,
     "lon1": 11.95,
     "lat0": -23.55,
     "lat1": 29.88
    },
    {
     "d": "M581 198 L580 329 L624 334 L656 334 L698 330 L699 199 L653 195 L620 195 Z",
     "x0": 580,
     "x1": 700,
     "y0": 195,
     "y1": 335,
     "lon0": 23.91,
     "lon1": 66.09,
     "lat0": -27.77,
     "lat1": 21.45
    },
    {
     "d": "M734 198 L733 329 L774 333 L809 333 L856 328 L856 198 L805 194 L764 195 Z",
     "x0": 733,
     "x1": 857,
     "y0": 194,
     "y1": 334,
     "lon0": 77.7,
     "lon1": 121.29,
     "lat0": -27.42,
     "lat1": 21.8
    },
    {
     "d": "M887 191 L887 321 L903 323 L903 319 L906 317 L941 308 L977 306 L1008 307 L1008 191 L972 187 L924 187 Z",
     "x0": 887,
     "x1": 1009,
     "y0": 187,
     "y1": 324,
     "lon0": 131.84,
     "lon1": 174.73,
     "lat0": -23.91,
     "lat1": 24.26
    }
   ],
   "seams": [
    {
     "x": 152.0,
     "lon": -126.56,
     "gap_deg": 11.25
    },
    {
     "x": 306.5,
     "lon": -72.25,
     "gap_deg": 12.3
    },
    {
     "x": 458.0,
     "lon": -18.98,
     "gap_deg": 11.95
    },
    {
     "x": 563.0,
     "lon": 17.93,
     "gap_deg": 11.95
    },
    {
     "x": 716.5,
     "lon": 71.89,
     "gap_deg": 11.6
    },
    {
     "x": 872.0,
     "lon": 126.56,
     "gap_deg": 10.55
    },
    {
     "x": 0.0,
     "lon": -180.0,
     "gap_deg": 10.55
    }
   ],
   "cams": [
    [
     -174.73,
     -132.19
    ],
    [
     -120.94,
     -78.4
    ],
    [
     -66.09,
     -24.96
    ],
    [
     -13.01,
     11.95
    ],
    [
     23.91,
     66.09
    ],
    [
     77.7,
     121.29
    ],
    [
     131.84,
     174.73
    ]
   ],
   "videos": {
    "straight": {
     "src": "videos/camctl/scene_01/straight.mp4",
     "bytes": 9604751
    },
    "left_turn": {
     "src": "videos/camctl/scene_01/left_turn.mp4",
     "bytes": 8047879
    },
    "recorded": {
     "src": "videos/anyview/argoverse2_01/all_cameras.mp4",
     "bytes": 8294568
    }
   },
   "controls": {
    "straight": {
     "src": "videos/camctl/scene_01/straight_control.mp4",
     "bytes": 2085062
    },
    "left_turn": {
     "src": "videos/camctl/scene_01/left_turn_control.mp4",
     "bytes": 2920833
    },
    "recorded": {
     "src": "videos/camctl/scene_01/recorded_control.mp4",
     "bytes": 2722287
    }
   }
  }
 }
};
