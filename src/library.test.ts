import { describe, expect, it } from 'vitest';
import { forgetModel, libraryModels, nameFromFile, rememberModel, renameModel } from './library';

describe('My characters', () => {
  it('names models from their files', () => {
    expect(nameFromFile('shiba.glb')).toBe('Shiba');
    expect(nameFromFile('red_fox-rigged.GLTF')).toBe('Red fox rigged');
    expect(nameFromFile('.vrm')).toBe('Model');
  });

  it('keeps each imported model once, with what is learnt about it and the name the user gives it', () => {
    rememberModel({ assetId: 'x1', fileName: 'shiba.glb' });
    rememberModel({ assetId: 'x1', fileName: 'shiba.glb', body: 'quadruped', like: 'dog' });
    renameModel('x1', '  Hachi ');
    rememberModel({ assetId: 'x1', fileName: 'shiba.glb', body: 'quadruped' });
    rememberModel({ assetId: 'x2', fileName: 'kid.glb', body: 'person' });
    expect(libraryModels()).toEqual([
      { assetId: 'x1', fileName: 'shiba.glb', name: 'Hachi', body: 'quadruped', like: 'dog' },
      { assetId: 'x2', fileName: 'kid.glb', name: 'Kid', body: 'person' },
    ]);
    forgetModel('x1');
    expect(libraryModels().map((m) => m.assetId)).toEqual(['x2']);
  });
});
