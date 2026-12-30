# Character models

Put rigged humanoid models here to replace the built-in looks. Any `.glb` file with a humanoid
skeleton works, for example the CC0 Quaternius "Universal Base Characters", Mixamo characters
exported as GLB, or `.vrm` files.

1. Copy the files into this folder, e.g. `Man.glb` and `Woman.glb`.
2. List which look each one replaces in `characters.json`:

   ```json
   {
     "ben": "Man.glb",
     "grandpa": "Man.glb",
     "maya": "Woman.glb",
     "grandma": "Woman.glb"
   }
   ```

3. Reload the app.

The look ids are `ben`, `maya`, `leo`, `zoe`, `grandpa` and `grandma`. Animals and any look that
isn't listed keep their built-in figures, as does a look whose file fails to load. Models are
turned to face forward, scaled to human height and straightened into a T-pose automatically, so
every motion plays on them. Mouth shapes and blinks work when the model has morph targets with the
usual names (`Blink`, `Smile`, `A`/`I`/`U`/`E`/`O`, `vrc.v_aa`...).

A model replaces the look's shape and clothes, so the character's colour setting doesn't change it.
