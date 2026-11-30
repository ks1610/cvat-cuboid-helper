# CVAT 3D Cuboid Helper

## Install (Chrome / Edge / Brave)
1. Open `chrome://extensions`, enable **Developer mode**.
2. **Load unpacked** → select this folder.
3. Open a CVAT **3D job** (CVAT Online `app.cvat.ai`, or local `localhost`).
   The panel appears bottom-right once the annotation page has loaded (drag the header to move it).
4. Other host (e.g. `http://192.168.1.10:8080`)? Add it to both `matches` arrays in `manifest.json`, then Reload the extension.

## Workflow
1. Pick an **object type** in the dropdown → ranges are shown.
2. In CVAT: choose the label, click **Shape** or **Track**, draw the cuboid → the extension applies the type's default size (midpoint of range) automatically. Untick "Auto-apply" to disable; use "Apply size to selected box" manually.
3. Place the box on the object. Select it → panel shows size check (✓/✗ vs range), bottom Z and **gap to ground**.
4. Ground: type **Ground Z**, or select a box that sits on the ground and click **Ground = box bottom** (saved per job). **Snap box to ground** moves the box down/up so its bottom touches ground.

## Object types without a JSON
Built-in defaults come from your table. Edit in **Manage object types**: edit JSON and Save, or select a box you sized correctly and click **Add type from selected box**.
Format: `{"name":"Xe buýt","cls":"Bus","L":[10,12.5],"W":[2.5,2.6],"H":[3,3.5]}`

## Notes / assumptions
- Z is up; Length = X axis (tick "Length = Y axis" if your data is the other way).
- Gap uses the lowest point of the (rotated) box vs a flat ground plane. On slopes, set ground per box.
- Reads CVAT's internal React/redux store, so it may need small tweaks after CVAT upgrades.
  If a size doesn't visibly update, change frame once; the data is saved either way.
