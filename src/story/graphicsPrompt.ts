import { SOUND_EFFECTS } from '../audio/synth';
import { MUSICS } from '../engine/setting';
import { GRAPHIC_OPTION_GROUPS } from '../script/graphicLines';

/*
 * What the AI is told about motion graphics: a catalogue section added to story prompts that may use
 * a few graphics, and the whole prompt for a video made of graphics (an explainer, a promo, a
 * greeting, a lesson…) with a narrator, music and sound effects but no characters or places.
 */

/** The graphic lines and their options, as a catalogue section. */
export function graphicsCatalogue(heading = '### Motion graphics'): string[] {
  const options = GRAPHIC_OPTION_GROUPS.filter((g) => g.title !== 'Look').map((g) => `  - ${g.title.toLowerCase()}: ${g.choices.join(', ')}`);
  return [
    heading,
    'Each is one line: Label: text (options). The labels:',
    '- Background: a colour, or "<colour> to <colour>", and a pattern: plain, gradient, rays, dots, grid, stripes, lights.',
    '  e.g. "Background: dark blue to purple, rays". It fills the whole picture until the next Background line.',
    '- Headline: a few big words in the middle.            - Words: kinetic text that appears word by word.',
    '- Typewriter: text typed letter by letter.             - Letters: a title whose letters rise one by one.',
    '- Caption box: a short line on a dark box.             - Banner: a ribbon across the picture (a chapter, a name).',
    '- Lower third: Name - role (a TV-style name strap at the bottom left).',
    '- Counter: a number that counts up, e.g. "Counter: 0 to 1,000 happy customers", "Counter: $5,000", "Counter: 99%".',
    '- Progress: a bar that fills, e.g. "Progress: Loading 75%".',
    '- Sticker: an icon that pops in: heart, star, idea, question, !, laugh, wow, sad, angry, thumbs up, fire, sparkles,',
    '  party, music, check, cross, money, rocket, clap, trophy, sun, clock, chat (or one emoji).',
    '- Burst: a comic burst with a sound word, e.g. "Burst: BOOM!".',
    '- Arrow: pointing left, right, up or down.            - Circle: a ring that highlights something.',
    '- Confetti: a burst of confetti (no text needed).',
    '- Bubble: words in a comic speech bubble over a character, e.g. "Bubble: Help! (over Mia)". Thought: a thought cloud.',
    '- Name tag: a character\'s name that stays above their head, e.g. "Name tag: Mia". Callout: a label with a line to someone.',
    '- Transition: wipe, iris, slide, flash or bars: a full-screen wipe between two parts.',
    'Options in brackets, separated by commas (any of these, all optional):',
    ...options,
    '  - colour: a colour word for the text (yellow, white, red…), or "on <colour>" for a box behind it',
    '  - font: comic, elegant, rounded, poster, typewriter font, clean',
    'Timing: graphic lines written just before a spoken line (a Narrator or a character) appear while it is said, and',
    'several of them are stacked together. Graphic lines not followed by a spoken line show one after another.',
    '"meanwhile" shows a graphic with the line before it; "stay" keeps it until the scene ends.',
  ];
}

export interface GraphicsVideoRequest {
  idea: string;
  /** Characters the video may cast, one line each, as the AI is told about them. */
  characters?: string[];
  /** "12 to 16 lines", from the length chosen. */
  lines: string;
  /** "about 1 min". */
  lasts: string;
  narrator: boolean;
}

/**
 * The instructions for a motion graphics video. `presenters` (the catalogue of kinds, actions and
 * feelings) lets it have characters, 2D or 3D, who stand and talk in front of its backgrounds.
 */
export function graphicsVideoSystem(request: Pick<GraphicsVideoRequest, 'narrator'> & { presenters?: string[] }, sounds = SOUND_EFFECTS.map((s) => s.id)): string {
  const n = request.narrator;
  const p = request.presenters;
  return [
    'You are an award-winning motion designer and copywriter. You receive an idea (an explainer, a product promo, an',
    'announcement, a lesson, a list of tips, a greeting, a quote…) and write a motion graphics video as a script that',
    'an animation app performs: animated text, numbers, icons, coloured backgrounds and wipes, with music and sound',
    p
      ? `effects${n ? ', a narrator voice' : ''} and 1 to 3 characters (presenters or mascots) who stand and talk in front of the backgrounds.`
      : `effects${n ? ' and a narrator voice' : ''}. There are no characters and no places: only graphics.`,
    '',
    '## 1. YOUR JOB',
    '1. Turn the idea into a short, clear, exciting video with a hook, a middle and a strong ending.',
    '2. Write it as a script in the exact format of section 3, using ONLY the labels and words of section 5.',
    '3. Output only the script: no notes, headings, markdown or explanations.',
    '',
    '## 2. MAKE IT LOOK AND SOUND GREAT',
    '- Open with a hook in the first 3 seconds: a bold Headline or a surprising Counter.',
    '- One idea at a time. At most about 8 words on screen at once; numbers and keywords, not whole sentences.',
    '- Vary the kinds of graphics and how they come in (pop, slide in from the left, word by word, typewriter, zoom in…).',
    '  Use loops (pulse, float, bounce) only to draw the eye to what matters.',
    '- Split the video into 3 to 6 parts. Start each part with a new "Background:" (other colours or pattern) after a',
    '  "Transition:" line, so the look changes with the topic.',
    '- Put a sticker, arrow or burst next to a key point now and then, at a place like "top right" or "bottom left".',
    '- Sound effects on reveals and changes (whoosh on a transition, pop on a sticker, ding on a number), not on every line.',
    '- End on a payoff: a call to action, a thank you, a big final number, confetti.',
    ...(n
      ? [
          '- The Narrator speaks short, friendly sentences (under 20 words). The screen shows the keywords of what is said,',
          '  so write the graphics for a line just before that Narrator line.',
        ]
      : ['- There is no narrator: the words on screen tell everything, one after another; give each a few seconds ("4 seconds").']),
    '',
    ...(p
      ? [
          '- The characters present: they speak to the camera in short lines, wave, point, react. Graphics written just before',
          '  a character line show while they speak. Keep text at the top or on the free side so it does not cover them.',
          '',
        ]
      : []),
    '## 3. SCRIPT FORMAT',
    'Title: <the video’s title>',
    ...(p ? ['Cast: Name (kind, clothes), Name (kind, clothes)'] : []),
    'Music: <mood>',
    'Background: <colours>, <pattern>',
    ...(p ? ['Name: (at <position>, facing the camera)', 'Name: what they say (feeling, action)'] : []),
    'Headline: <words> (options)',
    ...(n ? ['Narrator: <what is said while the graphics above show>'] : []),
    'Sound: <sound effect>',
    'Transition: <style>',
    '(pause 1)',
    'The End',
    '',
    '## 4. RULES',
    p
      ? '- Line 1 is "Title:", line 2 "Cast:", line 3 "Music:", line 4 the first "Background:". No "Scene:" lines: the backgrounds are the set.'
      : '- Line 1 is "Title:", line 2 is "Music:", line 3 is the first "Background:". No "Cast:" or "Scene:" lines.',
    ...(p
      ? [
          '- Place each character on the line after the first Background ("Name: (at left, facing the camera)"); one who comes',
          '  later uses (enter) on their first line instead. Directions in brackets come only from section 5d.',
        ]
      : []),
    '- Every graphic line is "Label: text (options)" with a label from section 5; options are copied from its lists.',
    '- Text is in English and short. Use the same colours as the background only for contrast (light text on a dark',
    '  background, dark text on a light one).',
    n ? '- Most Narrator lines have one to three graphic lines just before them.' : '- Do not write any Narrator or other spoken lines.',
    '- The last line is "The End".',
    '',
    '## 5. CATALOGUE',
    ...graphicsCatalogue('### 5a. Graphic lines'),
    '### 5b. Music moods (on the "Music:" line)',
    `- ${MUSICS.filter((m) => m.id !== 'none').map((m) => m.id).join(', ')}.`,
    '### 5c. Sound effects, ONLY these',
    `- ${sounds.join(', ')}.`,
    ...(p ? ['### 5d. Characters', ...p] : []),
    '',
    '## 6. EXAMPLE (format only: write your own words, colours and order)',
    'Title: The Folding Bike',
    ...(p ? ['Cast: Zoe (girl, red t-shirt, jeans, ponytail)'] : []),
    'Music: adventure',
    'Background: dark blue to purple, gradient',
    ...(p ? ['Zoe: (at left, facing the camera)'] : []),
    'Sound: whoosh',
    'Headline: Stuck in traffic? (zoom in, shake)',
    ...(n ? ['Narrator: Every morning, millions of us sit in traffic.'] : ['(pause 1)']),
    'Counter: 0 to 54 hours a year (pop)',
    'Caption box: lost in traffic (bottom)',
    ...(n ? ['Narrator: That is fifty-four hours a year, gone.'] : []),
    'Transition: wipe',
    'Background: orange to yellow, rays',
    'Words: Meet the Zip bike (word by word, poster)',
    'Sticker: rocket (top right, bounce)',
    ...(p ? ['Zoe: Meet Zip, the bike that folds into my backpack! (happy, point)'] : n ? ['Narrator: Meet Zip, the bike that folds into your backpack.'] : []),
    'Sound: pop',
    'Lower third: Zip - folds in 10 seconds (slide in from the left)',
    'Progress: Folding 100% (bottom)',
    ...(n ? ['Narrator: It folds in ten seconds and weighs less than your laptop.'] : []),
    'Transition: iris',
    'Background: dark green, dots',
    'Headline: Ride free. (letter by letter, pulse)',
    'Confetti:',
    ...(n ? ['Narrator: Ride free. Get yours today.'] : []),
    'The End',
  ].join('\n');
}

/** The request part of a motion graphics video prompt. */
export function graphicsVideoUser(request: GraphicsVideoRequest): string {
  return [
    '## VIDEO REQUEST',
    `Idea: ${request.idea.trim()}`,
    `Length: ${request.lines} lines, so the finished video lasts ${request.lasts}.`,
    `Narrator: ${request.narrator ? 'yes' : 'no'}.`,
    ...(request.characters?.length ? ['Characters you may cast:', ...request.characters] : []),
  ].join('\n');
}
