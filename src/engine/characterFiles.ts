/**
 * Ready-made character models that replace built-in looks. Drop rigged humanoid .glb (or .vrm)
 * files into public/characters/ and list them in public/characters/characters.json, e.g.
 * { "ben": "Man.glb", "maya": "Woman.glb" }; those looks then use the file, and every other look
 * (and any file that fails to load) keeps its built-in figure.
 */

let folder: string | null = null;
let listing: Promise<Record<string, string>> | null = null;

/** Turns the folder on (the app does this at start-up; tests and tools leave it off). */
export function setCharacterFolder(url: string) {
  folder = url.endsWith('/') ? url : `${url}/`;
  listing = null;
}

function readListing(): Promise<Record<string, string>> {
  if (!folder) return Promise.resolve({});
  listing ??= fetch(`${folder}characters.json`, { cache: 'no-cache' })
    .then((response) => (response.ok ? response.json() : {}))
    .then((json: unknown) => {
      if (!json || typeof json !== 'object' || Array.isArray(json)) return {};
      return Object.fromEntries(Object.entries(json).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
    })
    .catch(() => ({}));
  return listing;
}

/** The URL of the model file that replaces `look`, if one is listed. */
export async function characterFileFor(look: string): Promise<string | undefined> {
  const file = (await readListing())[look];
  return file && folder ? `${folder}${file.split('/').map(encodeURIComponent).join('/')}` : undefined;
}
