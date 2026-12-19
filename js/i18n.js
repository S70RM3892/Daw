const DICT = {
  ja: {
    play: '再生 (Space)', stop: '停止 (Space)', record: 'マイク録音', loop: 'ループ', metronome: 'メトロノーム',
    toStart: '先頭へ (Home)', undo: '元に戻す (Ctrl+Z)', redo: 'やり直す (Ctrl+Shift+Z)',
    new: '新規', open: '開く', save: '保存', exportWav: 'WAV書き出し', demo: 'デモ曲', help: 'ヘルプ', midi: 'MIDI接続',
    zoomIn: '拡大', zoomOut: '縮小',
    addSynth: '+ シンセ', addDrums: '+ ドラム', addAudio: '+ オーディオ読み込み',
    mute: 'ミュート', solo: 'ソロ', volume: '音量', pan: 'パン', deleteTrack: 'トラックを削除',
    confirmNew: '現在のプロジェクトを破棄して新規作成する？', confirmDemo: '現在のプロジェクトを破棄してデモ曲を読み込む？',
    confirmDeleteTrack: 'このトラックを削除する？',
    noClip: 'クリップを選ぶとここで編集できる。レーンの空いた所をダブルクリックで新規クリップ。',
    audioClip: 'オーディオクリップ。アレンジ画面でドラッグして移動、右端で長さ調整。',
    noTrack: 'トラックを選ぶ', snap: 'スナップ', velocity: 'ベロシティ', clipName: 'クリップ名',
    prHint: 'クリックで追加 / ドラッグで移動 / 右端で長さ / 右クリックで削除',
    preset: 'プリセット', osc1: 'OSC 1', osc2: 'OSC 2', octave: 'オクターブ', detune: 'デチューン', oscMix: 'OSCミックス',
    cutoff: 'カットオフ', resonance: 'レゾナンス', envAmt: 'フィルターEnv', attack: 'アタック', decay: 'ディケイ', sustain: 'サステイン', release: 'リリース',
    synth: 'シンセ', filter: 'フィルター', envelope: 'エンベロープ', eq: 'EQ', low: 'Low', mid: 'Mid', high: 'High',
    delay: 'ディレイ', mix: 'ミックス', time: 'タイム', feedback: 'フィードバック', reverb: 'リバーブ', send: 'センド',
    drumsInfo: '内蔵ドラムキット(合成音)。A〜Kキーで演奏できる。', audioInfo: 'オーディオトラック。ファイルをドロップするかマイクで録音。',
    master: 'マスター', rendering: '書き出し中…', exported: 'WAVを書き出した', nothingToExport: '書き出すクリップがない',
    saved: 'プロジェクトファイルを保存した', loadFailed: '読み込みに失敗', decodeFailed: 'この音声ファイルはデコードできない',
    micDenied: 'マイクを使えない', recording: '録音中… もう一度押すと終了', midiOk: 'MIDI入力を接続', midiNone: 'MIDIデバイスが見つからない', midiUnsupported: 'このブラウザはWeb MIDI非対応',
    storageFull: '自動保存に失敗(ブラウザの保存容量)。「保存」でファイルに書き出すこと。',
    helpTitle: '使い方',
    helpBody: [
      ['Space', '再生 / 停止'], ['Home', '先頭へ'], ['ルーラーをクリック', '再生位置を移動'], ['ルーラーをドラッグ', 'ループ範囲を設定'],
      ['レーンをダブルクリック', 'クリップ作成'], ['クリップをドラッグ / 右端', '移動 / 長さ変更'], ['Ctrl+D', 'クリップ複製'], ['Delete', '選択したノート・クリップを削除'],
      ['A W S E D F T G Y H U J K', '鍵盤として演奏 (Z / X でオクターブ)'], ['矢印キー', '選択ノートを移動'], ['Ctrl+A', 'ノート全選択'],
      ['Ctrl+Z / Ctrl+Shift+Z', '元に戻す / やり直す'], ['Ctrl+S', 'プロジェクトをファイル保存'], ['Ctrl+ホイール', '横ズーム'], ['音声ファイルをドロップ', 'オーディオトラックに読み込み'],
    ],
    close: '閉じる',
  },
  en: {
    play: 'Play (Space)', stop: 'Stop (Space)', record: 'Record microphone', loop: 'Loop', metronome: 'Metronome',
    toStart: 'Go to start (Home)', undo: 'Undo (Ctrl+Z)', redo: 'Redo (Ctrl+Shift+Z)',
    new: 'New', open: 'Open', save: 'Save', exportWav: 'Export WAV', demo: 'Demo song', help: 'Help', midi: 'Connect MIDI',
    zoomIn: 'Zoom in', zoomOut: 'Zoom out',
    addSynth: '+ Synth', addDrums: '+ Drums', addAudio: '+ Import audio',
    mute: 'Mute', solo: 'Solo', volume: 'Volume', pan: 'Pan', deleteTrack: 'Delete track',
    confirmNew: 'Discard the current project and start a new one?', confirmDemo: 'Discard the current project and load the demo song?',
    confirmDeleteTrack: 'Delete this track?',
    noClip: 'Select a clip to edit it here. Double-click an empty lane to create one.',
    audioClip: 'Audio clip. Drag it in the arrangement to move, drag its right edge to trim.',
    noTrack: 'Select a track', snap: 'Snap', velocity: 'Velocity', clipName: 'Clip name',
    prHint: 'Click to add / drag to move / right edge to resize / right-click to delete',
    preset: 'Preset', osc1: 'OSC 1', osc2: 'OSC 2', octave: 'Octave', detune: 'Detune', oscMix: 'OSC mix',
    cutoff: 'Cutoff', resonance: 'Resonance', envAmt: 'Filter env', attack: 'Attack', decay: 'Decay', sustain: 'Sustain', release: 'Release',
    synth: 'Synth', filter: 'Filter', envelope: 'Envelope', eq: 'EQ', low: 'Low', mid: 'Mid', high: 'High',
    delay: 'Delay', mix: 'Mix', time: 'Time', feedback: 'Feedback', reverb: 'Reverb', send: 'Send',
    drumsInfo: 'Built-in synthesized drum kit. Play it with the A–K keys.', audioInfo: 'Audio track. Drop a file or record the microphone.',
    master: 'Master', rendering: 'Rendering…', exported: 'WAV exported', nothingToExport: 'Nothing to export yet',
    saved: 'Project file saved', loadFailed: 'Could not load', decodeFailed: 'This audio file could not be decoded',
    micDenied: 'Microphone unavailable', recording: 'Recording… press again to finish', midiOk: 'MIDI input connected', midiNone: 'No MIDI device found', midiUnsupported: 'Web MIDI is not supported in this browser',
    storageFull: 'Autosave failed (browser storage). Use Save to write a file.',
    helpTitle: 'How to use',
    helpBody: [
      ['Space', 'Play / stop'], ['Home', 'Go to start'], ['Click the ruler', 'Move the playhead'], ['Drag the ruler', 'Set the loop range'],
      ['Double-click a lane', 'Create a clip'], ['Drag a clip / its right edge', 'Move / resize'], ['Ctrl+D', 'Duplicate clip'], ['Delete', 'Delete selected notes or clip'],
      ['A W S E D F T G Y H U J K', 'Play notes (Z / X change octave)'], ['Arrow keys', 'Move selected notes'], ['Ctrl+A', 'Select all notes'],
      ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / redo'], ['Ctrl+S', 'Save project to a file'], ['Ctrl+wheel', 'Horizontal zoom'], ['Drop an audio file', 'Import into an audio track'],
    ],
    close: 'Close',
  },
};

export function makeT(getLang) {
  return (key) => DICT[getLang()]?.[key] ?? DICT.en[key] ?? key;
}

export function detectLang() {
  const saved = localStorage.getItem('daw.lang');
  if (saved === 'ja' || saved === 'en') return saved;
  return (navigator.language || 'en').startsWith('ja') ? 'ja' : 'en';
}
