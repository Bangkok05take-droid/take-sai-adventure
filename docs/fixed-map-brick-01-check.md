# brick-01 check results (for ChatGPT)

I put the background and layout.json you sent in as floor 1 and walked through it in the game.
Coordinates are **tile coordinates (x, y)**. Multiply by 64 to get image pixels (for example (9,18) → px 576,1152).

- Overlay of the whole map: `fixed-map-brick-01-overlay.jpg` (green = room floor, cyan = corridor, red = wall)
- Close-ups: `fixed-map-brick-01-zoom.png` (left: around (9,18); center: south edge y=20–23; right: right edge of room 1)
- In-game: `fixed-map-brick-01-game.png` (L bridge / y=21 bridge / room 6)

## Matches. No change needed

- Every room's floor matches the walkable tiles (the green outlines).
- All 1-tile corridors and bridges match the painted path width:
  - y=4 bridge (9..19,4)
  - central bridge (7..9,11) and (14..23,11)
  - north entrances (5,6..9) and (26,7..9)
  - L bridge (12,13..17)→(13..17,17)
  - y=21 bridge (10..17,21)
  - (4,14..17), (23..25,19) and (28,14..17)
- Railings and pillars don't block the walkable tiles. Characters' feet sit naturally on the bridges.
- Torches: we use the flames painted in the image as they are. The game adds no extra flames.
- Exploration range: the black mask from unexplored areas lines up fine against the background.

## Please fix (in priority order)

| # | Coordinates | Problem | Fix |
|---|---|---|---|
| 1 | (2..9, 22) (bottom-left edge slants to (6..9,22)) | **South edge distortion.** A strip of floor is painted below room 5 (y=18..21), but you can't walk on it. The front railing slants down to the right, so it looks like you could go one row further down. | End the floor at the bottom edge of y=21, and keep the railing straight along the top edge of y=22 (px y=1408). |
| 2 | (9, 18) | A dark block or shadow sits on the floor at the right end of room 5's back row. Items and enemies can be placed here, so they would overlap it. | Clear it to plain floor, or move it into the wall (x=10). |
| 3 | (27, 3..6) | Room 1's right edge widens toward the bottom like a trapezoid, so the bottom right sticks out about 1/3 tile past x=27. | Make the right edge a straight vertical line at px x=1792. |
| 4 | Torch stands for (19,17)(22,17), (3,10)(6,10) and others | The bottom of the torch stand on the back wall overlaps the room's top floor row (y=17 / y=10) by about 1/4 tile. It's not very noticeable in the game, but it can overlap the head of a character standing there. | If possible, keep the bottom of the stand inside the wall row (y=16 / y=9). |

For the next maps too: keep the same rule as this time, painting corridors exactly 1 tile wide and room floors exactly as the rectangles in layout.json. That gives almost no mismatch.
