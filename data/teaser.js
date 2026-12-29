/* teaser film chapters, written by the teaser build script; do not edit by hand */
window.PWP_TEASER = {
 "src": "videos/teaser/pwp_teaser.mp4",
 "poster": "img/teaser/poster.jpg",
 "w": 1920,
 "h": 1080,
 "fps": 30,
 "frames": 1941,
 "duration": 64.7,
 "poster_t": 64.667,
 "bytes": 18863375,
 "chapters": [
  {
   "t": 0.0,
   "label": "Seven cameras in. 360\u00b0 out."
  },
  {
   "t": 9.0,
   "label": "Stage I \u00b7 learn the sphere"
  },
  {
   "t": 17.97,
   "label": "Driving has cameras, not panoramas"
  },
  {
   "t": 26.33,
   "label": "Stage II \u00b7 outpaint the whole sphere"
  },
  {
   "t": 33.63,
   "label": "Any view in"
  },
  {
   "t": 41.73,
   "label": "Choose the path"
  },
  {
   "t": 53.96,
   "label": "PwP"
  }
 ],
 "note": "Built by code from real material. Generated pixels are PwP output frames, each held for whole output frames (never interpolated): clips play at their capture rate, at most 15 fps (sources captured faster play slowed down); the Stage I clips pause while their masks are on. Training data and inputs are labelled on screen; transitions are warps of the same frames. Stage I globes show held-out 360-1M clips to illustrate the data type; the Stage I masks are illustrative."
};
