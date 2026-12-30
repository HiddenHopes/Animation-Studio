import './placeLibrary';
import './objectLibrary';
import { getAsset } from './assets';
import { retryMissingImages, setImageSource } from './engine/images2d';
import { ASSETS_STORED } from './projectFile';
import { libraryModels } from './library';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { setCharacterFolder } from './engine/characterFiles';
import { startModelSync } from './modelSync';
import './styles.css';
import { cleanUpFiles } from './assetCleanup';
import { useEditor } from './store';

// Imported 2D drawings (characters, objects, backgrounds) are read from the asset store.
setImageSource(getAsset);
// A project file opened brings its pictures: any that were missing are read again.
window.addEventListener(ASSETS_STORED, retryMissingImages);
// Model files in public/characters/ can replace built-in looks (see the README there).
setCharacterFolder(`${import.meta.env.BASE_URL}characters/`);
// Imported models tell the project what they are (a person, or which animal) once they load.
startModelSync();
// Scripts can cast the user's imported models as soon as the page opens.
libraryModels();

// A while after opening, stored files nothing has used for a week are removed (see assetCleanup.ts).
const cleanUpLater = () => setTimeout(() => void cleanUpFiles(useEditor.getState().project).catch((error) => console.warn('Could not tidy stored files', error)), 15_000);
if (useEditor.persist.hasHydrated()) cleanUpLater();
else useEditor.persist.onFinishHydration(cleanUpLater);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
