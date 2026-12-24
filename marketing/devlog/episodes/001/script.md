# Episode 1: The terminal discovers color

Talking script for the 66 second presentation. Times match `ep001.mp4` and `ep001-vertical.mp4`; both are silent.

| Time | On screen | Say |
| --- | --- | --- |
| 0:00 | Title | "Day one of building Sentiora. Color support is merged and tested. It's also completely grey." |
| 0:04 | The program asks for color | "On the left is what the program sends. 32 means green, 31 means red. On the right is what we showed: grey." |
| 0:12 | The function nobody called | "This function collects the colors. Search for who uses it, and you find one result: itself." |
| 0:21 | Why the tests were green | "So why did 397 tests pass? This one used a fake runtime that brought its own colors. The real one never sent any." |
| 0:31 | The fix | "Three connections. The runtime sends the colors, the bridge asks for them, and the screen paints them. And there it is." |
| 0:43 | Clickable paths | "Links had the same problem: built, never registered. Now you can open a file. Scripts only offer their folder." |
| 0:52 | A test with no stand-ins | "This test starts a real program and checks the painted page. If it comes loose again, we'll know." |
| 1:01 | Next episode | "Next, command blocks. Written, merged, and, you guessed it, not connected." |
