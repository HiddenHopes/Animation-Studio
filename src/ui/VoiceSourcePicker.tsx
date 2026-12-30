import { ONLINE_PRESETS, VOICE_SOURCES, onlinePreset, type OnlinePresetId, type VoiceSettings, type VoiceSourceId } from '../audio/voiceSource';

/** Where the script's voices come from: this PC, an online service, or none yet (draft). */
export function VoiceSourcePicker({ settings, onChange, disabled }: { settings: VoiceSettings; onChange(s: VoiceSettings): void; disabled?: boolean }) {
  const source = VOICE_SOURCES.find((s) => s.id === settings.source)!;
  const { online } = settings;
  const preset = ONLINE_PRESETS.find((p) => p.id === online.preset) ?? ONLINE_PRESETS[0];
  const setOnline = (patch: Partial<VoiceSettings['online']>) => onChange({ ...settings, online: { ...online, ...patch } });

  return (
    <div className="voice-source">
      <select value={settings.source} disabled={disabled} onChange={(e) => onChange({ ...settings, source: e.target.value as VoiceSourceId })}>
        {VOICE_SOURCES.map((s) => (
          <option key={s.id} value={s.id}>
            {s.label}
          </option>
        ))}
      </select>
      <p className="hint">{source.note}</p>
      {settings.source === 'online' && (
        <div className="online-voice">
          <label>
            Service
            <select
              value={online.preset}
              disabled={disabled}
              onChange={(e) => onChange({ ...settings, online: onlinePreset(e.target.value as OnlinePresetId, online.key) })}
            >
              {ONLINE_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <p className="hint">{preset.note}</p>
          <label>
            Address
            <input value={online.baseUrl} disabled={disabled} placeholder="https://…/v1" onChange={(e) => setOnline({ baseUrl: e.target.value })} />
          </label>
          <label>
            Model
            <input value={online.model} disabled={disabled} placeholder="tts-1" onChange={(e) => setOnline({ model: e.target.value })} />
          </label>
          <label>
            API key
            <input
              type="password"
              autoComplete="off"
              value={online.key}
              disabled={disabled}
              placeholder={online.preset === 'kokoro-server' ? 'Not needed' : 'Paste your key'}
              onChange={(e) => setOnline({ key: e.target.value })}
            />
          </label>
          <label className="inline">
            <input type="checkbox" checked={online.appVoices} disabled={disabled} onChange={(e) => setOnline({ appVoices: e.target.checked })} />
            The service knows this app's voice names (Kokoro servers do)
          </label>
          <p className="hint">The key is kept only in this browser and sent only to the address above.</p>
        </div>
      )}
    </div>
  );
}
