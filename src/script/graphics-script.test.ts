import { describe, expect, it } from 'vitest';
import type { PreparedVoice } from '../audio/voice';
import type { Graphic, Project, ScriptSettings } from '../engine/types';
import { readGraphicLine, readGraphicOption, type GraphicLine } from './graphicLines';
import { parseScript, type SpeechLine } from './parse';
import { planScene } from './plan';
import { evaluateTransform } from '../engine/evaluate';
import { scriptTokens } from './tokens';
import { GRAPHICS_EXAMPLE_SCRIPT } from './example';
import { cleanScript, storyMessages, type CleanNotes } from '../story/prompt';
import { findColor } from './graphicLines';

const voice = (duration: number): PreparedVoice => ({ assetId: 'asset', label: '', duration, lipSync: { rate: 30, open: [0], shape: ['aa'] } });

function build(text: string, graphics: Graphic[] = []) {
  const project: Project = { version: 1, name: 'Test', scene: { duration: 5, fps: 30, entities: [], shots: [], narration: [], graphics } };
  const settings: ScriptSettings = { text, voices: {}, autoCamera: true, gap: 'normal' };
  const { lines, problems } = parseScript(text);
  const voices = new Map(lines.filter((l): l is SpeechLine => l.kind === 'speech').map((l) => [l, voice(3)]));
  const built = planScene(project, lines, voices, settings, problems);
  return { project: built, graphics: built.scene.graphics ?? [], problems, lines };
}

const line = (label: string, body: string) => readGraphicLine(label, body, 1);

describe('graphic lines in scripts', () => {
  it('reads each kind of graphic line with its text', () => {
    expect(line('headline', 'Big News! (pop, pulse, yellow)')).toMatchObject({ preset: 'headline', patch: { text: 'Big News!', enter: 'pop', loop: 'pulse', color: expect.any(String) } });
    expect(line('lower third', 'Mia Lopez - Head baker').patch).toMatchObject({ text: 'Mia Lopez', subtext: 'Head baker' });
    expect(line('counter', '0 to 1,000 happy customers').patch).toMatchObject({ from: 0, to: 1000, suffix: ' happy customers' });
    expect(line('counter', '$5,000').patch).toMatchObject({ from: 0, to: 5000, prefix: '$' });
    expect(line('counter', '99.5%').patch).toMatchObject({ to: 99.5, decimals: 1, suffix: '%' });
    expect(line('progress', 'Loading 75%').patch).toMatchObject({ to: 75, subtext: 'Loading' });
    expect(line('sticker', 'heart').patch.text).toBe('❤️');
    expect(line('sticker', '🚀').patch.text).toBe('🚀');
    expect(line('sticker', 'splash')).toMatchObject({ preset: 'pow', patch: { text: 'SPLASH' } });
    expect(line('boom', '').patch.text).toBe('BOOM!');
    expect(line('arrow', 'pointing left').patch.rotation).toBe(180);
    expect(line('background', 'dark blue to purple, rays').patch).toMatchObject({ pattern: 'rays', color: expect.any(String), accent: expect.any(String) });
    expect(line('background', 'none').clear).toBe(true);
    expect(line('typewriter', 'Once upon a time (bottom, 5 seconds)')).toMatchObject({ seconds: 5, patch: { y: 0.84 } });
  });

  it('reads options for coming in, going out, place, size, look and timing', () => {
    expect(readGraphicOption('slide in from the right')).toEqual({ enter: 'slide-right' });
    expect(readGraphicOption('slides left')).toEqual({ enter: 'slide-right' });
    expect(readGraphicOption('rise')).toEqual({ enter: 'slide-down' });
    expect(readGraphicOption('fade out')).toEqual({ exit: 'fade' });
    expect(readGraphicOption('slide out to the left')).toEqual({ exit: 'slide-left' });
    expect(readGraphicOption('exit: zoom')).toEqual({ exit: 'zoom' });
    expect(readGraphicOption('word by word')).toEqual({ enter: 'words' });
    expect(readGraphicOption('spinning')).toEqual({ loop: 'spin' });
    expect(readGraphicOption('top left')).toEqual({ x: 0.22, y: 0.16 });
    expect(readGraphicOption('huge')).toEqual({ scale: 1.9 });
    expect(readGraphicOption('comic')).toEqual({ font: 'comic' });
    expect(readGraphicOption('on dark blue')?.background).toBeTruthy();
    expect(readGraphicOption('red text')?.color).toBeTruthy();
    expect(readGraphicOption('for 4 seconds')).toEqual({ seconds: 4 });
    expect(readGraphicOption('stay')).toEqual({ stay: true });
    expect(readGraphicOption('over Mia')).toEqual({ who: 'Mia' });
    expect(readGraphicOption('banana')).toBeUndefined();
  });

  it('parses graphic lines among the rest, with names and unknown options checked', () => {
    const { lines, problems } = parseScript(['Mia: Hello!', 'Sticker: heart (over Mia, pulse)', 'Name tag: Mia', 'Headline: Wow (banana)', 'Bubble: Hi! (over Sam)'].join('\n'));
    const graphics = lines.filter((l): l is GraphicLine => l.kind === 'graphic');
    expect(graphics.map((g) => g.preset)).toEqual(['heart', 'name-tag', 'headline', 'speech']);
    expect(graphics[0].who).toBe('Mia');
    expect(graphics[1].who).toBe('Mia');
    expect(problems.map((p) => p.message)).toEqual([expect.stringContaining('banana'), expect.stringContaining('Sam')]);
    // Graphic labels are not speakers.
    expect(lines.filter((l) => l.kind === 'speech').length).toBe(1);
  });

  it('shows graphics with the spoken line after them, stacked, and others one after another', () => {
    const { graphics, project } = build(
      ['Headline: Sales doubled', 'Counter: 0 to 200%', 'Narrator: This year our sales doubled.', 'Words: Thank you all', 'Sticker: party'].join('\n'),
    );
    const narration = project.scene.narration[0];
    const [background, headline, counter, words, sticker] = graphics;
    // Only graphics and a narrator: the video gets its own background, under everything, all the way.
    expect(background.kind).toBe('backdrop');
    expect(background.start).toBe(0);
    expect(background.duration).toBeCloseTo(project.scene.duration, 3);
    expect(headline.start).toBeCloseTo(narration.start, 3);
    expect(counter.start).toBeCloseTo(narration.start + 0.25, 1);
    expect(headline.duration).toBeGreaterThanOrEqual(3);
    expect(headline.y).toBeLessThan(counter.y);
    // After the line: one by one.
    expect(words.start).toBeGreaterThan(narration.start + 2.9);
    expect(sticker.start).toBeGreaterThanOrEqual(words.start + words.duration);
    expect(project.scene.duration).toBeGreaterThanOrEqual(sticker.start + sticker.duration);
    expect(graphics.every((g) => g.fromScript)).toBe(true);
  });

  it('puts a graphic with the line before on "(meanwhile)", and follows characters', () => {
    const { graphics, project } = build(['Mia: Look at this! (in a bubble)', 'Sticker: star (over Mia, meanwhile)', 'Bubbles: on', 'Leo: Wow.'].join('\n'));
    const mia = project.scene.entities.find((e) => e.name === 'Mia')!;
    const leo = project.scene.entities.find((e) => e.name === 'Leo')!;
    const [bubble, star, leoBubble] = graphics;
    expect(bubble).toMatchObject({ kind: 'bubble', text: 'Look at this!', follow: mia.id });
    expect(star).toMatchObject({ kind: 'sticker', follow: mia.id });
    expect(star.start).toBeCloseTo(bubble.start, 3);
    expect(leoBubble).toMatchObject({ kind: 'bubble', text: 'Wow.', follow: leo.id });
    // There are characters, so no background was added.
    expect(graphics.some((g) => g.kind === 'backdrop')).toBe(false);
  });

  it('keeps a background (or a staying graphic) to the end of its scene, and wipes between scenes', () => {
    const { graphics, project } = build(
      ['Background: yellow dots', 'Headline: Part one (stay)', 'Narrator: The first part.', 'Transition: iris', 'Scene: park', 'Mia: Hello!'].join('\n'),
    );
    const sceneTwo = project.scene.changes![0].start;
    const background = graphics.find((g) => g.kind === 'backdrop')!;
    const headline = graphics.find((g) => g.text === 'Part one')!;
    const iris = graphics.find((g) => g.kind === 'transition')!;
    expect(background).toMatchObject({ pattern: 'dots', start: 0 });
    expect(background.start + background.duration).toBeCloseTo(sceneTwo, 3);
    expect(headline.start + headline.duration).toBeCloseTo(sceneTwo, 3);
    expect(iris.transition).toBe('iris');
    expect(iris.start + iris.duration / 2).toBeCloseTo(sceneTwo, 3);
    // The wipe replaces the fade through black at that cut.
    expect(project.scene.fades!.some((f) => Math.abs(f.start - sceneTwo) < 0.01 && f.from === 1)).toBe(false);
  });

  it('replaces its own graphics when built again, and keeps ones added by hand', () => {
    const mine = { id: 'mine', kind: 'text', start: 0, duration: 1, text: 'Mine' } as Graphic;
    const first = build('Headline: One', [mine]);
    const again = build('Headline: Two', first.graphics);
    expect(again.graphics.map((g) => (g.kind === 'backdrop' ? 'background' : g.text))).toEqual(['Mine', 'background', 'Two']);
  });

  it('marks graphic lines in the script box, not as speakers', () => {
    const text = 'Headline: Big News! (pop, pulse)\nMia: Hi!';
    const tokens = scriptTokens(text);
    expect(tokens.find((t) => t.text === 'Headline')?.kind).toBe('graphic');
    expect(tokens.filter((t) => t.kind === 'graphicOption').map((t) => t.text)).toEqual(['pop', 'pulse']);
    const speaker = tokens.find((t) => t.kind === 'speaker');
    expect(speaker?.groups[0].choices).toEqual(expect.not.arrayContaining(['Headline']));
  });

  it('builds the motion graphics example without problems: music, title, parts and dark text on light backgrounds', () => {
    const { graphics, problems, project } = build(GRAPHICS_EXAMPLE_SCRIPT);
    expect(problems).toEqual([]);
    expect(project.scene.captions ?? []).toEqual([]);
    const title = graphics.find((g) => g.text === 'Bean There Café')!;
    expect(title).toMatchObject({ enter: 'letters', start: 0.2 });
    const backgrounds = graphics.filter((g) => g.kind === 'backdrop');
    expect(backgrounds.length).toBe(3);
    // Each background changes under the wipe before it, at the moment the picture is fully covered.
    const wipes = graphics.filter((g) => g.kind === 'transition');
    expect(backgrounds[0].start + backgrounds[0].duration).toBeCloseTo(backgrounds[1].start, 3);
    expect(backgrounds[1].start).toBeCloseTo(wipes[0].start + wipes[0].duration / 2, 1);
    expect(backgrounds[1].enter).toBe('none');
    expect(graphics.filter((g) => g.kind === 'transition').map((g) => g.transition)).toEqual(['wipe', 'iris']);
    // "Fresh beans" asked for dark brown; the counter on the cream background turned dark by itself.
    const counter = graphics.find((g) => g.kind === 'counter')!;
    expect(counter.color).toBe(findColor('dark brown'));
    const music = [project.scene.music, ...(project.scene.changes ?? []).map((c) => c.music)];
    expect(music).toContain('jazzy');
    expect(graphics.find((g) => g.kind === 'confetti')).toBeTruthy();
  });

  it('shades colours with dark and light', () => {
    expect(findColor('dark blue')).not.toBe(findColor('blue'));
    expect(findColor('light blue')).not.toBe(findColor('blue'));
    expect(findColor('purple')).toBeTruthy();
    expect(findColor('banana')).toBeUndefined();
  });

  it('asks the AI for a motion graphics video, and keeps its graphic lines when tidying the answer', () => {
    const [system, user] = storyMessages({ kind: 'graphics', idea: 'A promo for a bakery', length: 'short', narrator: true, characters: [] });
    expect(system.content).toContain('motion designer');
    expect(system.content).toContain('Lower third:');
    expect(system.content).not.toContain('Cast: Mia');
    expect(user.content).toContain('A promo for a bakery');
    const story = storyMessages({ idea: 'Two friends', length: 'short', narrator: false, characters: [], graphics: true }, () => 0.5);
    expect(story[0].content).toContain('Motion graphics');
    expect(storyMessages({ idea: 'Two friends', length: 'short', narrator: false, characters: [] }, () => 0.5)[0].content).not.toContain('Lower third:');

    const notes: CleanNotes = { dropped: [], commented: [] };
    const tidy = cleanScript(['**Headline:** "Fresh bread!" (pop, sparkly)', 'Confetti:', 'Transition: Iris', 'Sticker (top right): heart', 'Narrator: Come in!'].join('\n'), notes);
    expect(tidy.split('\n')).toEqual(['Headline: Fresh bread! (pop)', 'Confetti:', 'Transition: iris', 'Sticker: heart (top right)', 'Narrator: Come in!']);
    expect(notes.dropped).toEqual([{ line: 'Headline: Fresh bread!', words: ['sparkly'] }]);
  });

  it('turns a caption with graphic options into a caption box, and keeps plain captions', () => {
    const { lines } = parseScript(['Caption: croissants, tarts, rolls (bottom)', 'Caption: Later that day...', 'Caption: The (big) day'].join('\n'));
    expect(lines.map((l) => l.kind)).toEqual(['graphic', 'caption', 'caption']);
    expect(lines[0]).toMatchObject({ preset: 'subtitle-box', patch: { text: 'croissants, tarts, rolls', y: 0.84 } });
  });

  it('lets characters present a graphics video in front of its backgrounds', () => {
    const { graphics, problems, project } = build(GRAPHICS_EXAMPLE_SCRIPT);
    expect(problems).toEqual([]);
    const bea = project.scene.entities.find((e) => e.name === 'Bea');
    expect(bea?.kind).toBe('character');
    // She walks in for her line in the last part, so she is off stage before it.
    const third = graphics.filter((g) => g.kind === 'backdrop')[2];
    expect(bea?.kind === 'character' && bea.offstage?.[0]).toMatchObject({ start: 0 });
    expect(bea?.kind === 'character' && bea.offstage![0].end).toBeGreaterThan(third.start - 0.01);
    // Still a graphics video: a title in letters, no black cards, no automatic background on top of hers.
    expect(graphics.find((g) => g.text === 'Bean There Café')?.enter).toBe('letters');
    expect(project.scene.captions ?? []).toEqual([]);
    expect(graphics.filter((g) => g.kind === 'backdrop').length).toBe(3);
    // Talking to nobody else, she turns to the viewer.
    const said0 = bea?.kind === 'character' ? bea.voices[0] : undefined;
    expect(Math.abs(evaluateTransform(bea!, said0!.start + 1).rotation[1])).toBeLessThan(1);
    // The lower third shows while she speaks.
    const lower = graphics.find((g) => g.kind === 'lowerThird')!;
    const said = bea?.kind === 'character' ? bea.voices[0] : undefined;
    expect(lower.start).toBeCloseTo(said!.start, 3);
  });

  it('asks the AI for presenters in a graphics video only when wanted', () => {
    const plain = storyMessages({ kind: 'graphics', idea: 'A promo', length: 'short', narrator: true, characters: [] });
    expect(plain[0].content).toContain('No "Cast:"');
    const withCast = storyMessages({ kind: 'graphics', idea: 'A promo', length: 'short', narrator: true, presenters: true, characters: [], imported: [{ name: 'Buddy', description: 'a dog the user drew' }] });
    expect(withCast[0].content).toContain('Cast: Zoe');
    expect(withCast[0].content).toContain('5d. Characters');
    expect(withCast[1].content).toContain('Buddy');
  });
});
