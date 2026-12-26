### y2k-eye

[![eye following the cursor and blinking](making-of/eye.webp)](https://crinzip.github.io/y2k-eye/)

an eye that follows your cursor, [try it](https://crinzip.github.io/y2k-eye/) + curated by [@crinzip](https://crinzip.com/)

## costs and setup

- 53 prompts + 1h 30min (roughly)
- $0.43 on images + ~$17 on claude (api prices, but this was done using a subscription)
- llm: claude opus 5.6
- image models: seedream 5.5, nano banana 3

*note: these costs only count what's in the final version, not things that i added and later cut. with those, the costs would be maybe like 2x the current ones.*

## how it was made

[![my prompts and what each one changed](making-of/making-of.webp)](making-of/making-of.mp4)

<details>
<summary><b>ideas breakdown:</b> 10 by me, 4 by llm. all images and code created by models</summary>

me (@crinzip): *eye that follows the cursor, y2k / ps2 style, blinking, head movement, slow burst in the iris, squares reacting to the cursor, particles on the lines, vhs effect, blur, @crinzip link*

llm (opus 5.6): *translucent squares (from a reference), thin lines, pupil changing size, how the gaze glides and jumps*

</details>

<details>
<summary><b>references given</b></summary>

1. [phase paradox](https://en.wikipedia.org/wiki/Phase_Paradox) cover by eijiro mori, hiroe suzuki + team (sony, 2001)  
2. [stupid dream](https://commons.wikimedia.org/wiki/File:Porcupine_Tree_-_Stupid_Dream.jpg) cover by [lasse hoile](https://lassehoile.blogspot.com/) ([cc by-sa 2.5](https://creativecommons.org/licenses/by-sa/2.5/))

[<img src="https://raw.githubusercontent.com/xlenore/ps2-covers/main/covers/default/SCPS-15005.jpg" height="240" alt="phase paradox, ps2 cover">](https://en.wikipedia.org/wiki/Phase_Paradox) [<img src="https://upload.wikimedia.org/wikipedia/commons/3/3b/Porcupine_Tree_-_Stupid_Dream.jpg" height="240" alt="stupid dream by porcupine tree, 2006 reissue cover">](https://lassehoile.blogspot.com/)

</details>

## License

The code and images are released under [CC0 1.0 Universal](LICENSE). You may copy, modify and distribute them, including for commercial use, without permission or attribution. This does not include the two reference covers shown above, which belong to their owners.

Third-party components keep their own licenses: the [Michroma font](licenses/michroma-font.txt) (SIL Open Font License 1.1) and a [hash function](licenses/hash-function.txt) by David Hoskins (MIT).

## For Agents / Bots

```
TYPE      static site: HTML, ES modules, WebGL2. No build, dependencies or tests
RUN       python3 -m http.server 8000 --bind 127.0.0.1   (from the repo root)
OPEN      http://127.0.0.1:8000/   (file:// fails: modules and fetch need HTTP)
VERIFY    <body> gets class "live" and the console shows no errors
          class "still" = no WebGL2, or a file failed to load
DEPLOY    any static host, files as they are

FILES
index.html   markup, styles, Content-Security-Policy (same-origin only)
eye.js       motion, input, render loop. Settings: ZOOM, BLUR
shaders.js   GLSL. Setting: A in tapeFS (tape strength, 0 to 1)
assets/      images and font used by the site
making-of/   README media, not used by the site

RULES
- Keep paths relative: the site is served from /y2k-eye/
- External resources are blocked by the CSP. Keep everything local
- Coordinates use a 1280x720 space, y down
- LIDS and CURVES in eye.js are traced from the images in assets/.
  Replacing those images means tracing them again
- linePoint() in eye.js must match lineVS in shaders.js
```
