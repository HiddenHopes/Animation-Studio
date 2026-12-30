import { useState } from 'react';
import { Inspector } from './ui/Inspector';
import { Outliner } from './ui/Outliner';
import { Timeline } from './ui/Timeline';
import { Toolbar } from './ui/Toolbar';
import { Viewport } from './ui/Viewport';
import { ModelNotice } from './ui/ModelNotice';
import { NoticeStack } from './ui/notices';
import { VoiceNotice } from './ui/VoiceNotice';
import { Welcome } from './ui/Welcome';
import { usePlayback, useShortcuts } from './ui/hooks';

export type SidePanel = 'none' | 'add' | 'details';

export function App() {
  usePlayback();
  useShortcuts();
  // On small screens the side panels open over the view, one at a time.
  const [panel, setPanel] = useState<SidePanel>('none');
  return (
    <div className={`app${panel === 'none' ? '' : ` show-${panel}`}`}>
      <Toolbar panel={panel} onPanel={(p) => setPanel((now) => (now === p ? 'none' : p))} />
      <Outliner />
      <Viewport />
      <Inspector />
      <Timeline />
      <Welcome />
      <NoticeStack>
        <VoiceNotice />
        <ModelNotice />
      </NoticeStack>
    </div>
  );
}
