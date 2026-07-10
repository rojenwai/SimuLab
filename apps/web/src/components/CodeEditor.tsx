'use client';

import { javascript } from '@codemirror/lang-javascript';
import { oneDark } from '@codemirror/theme-one-dark';
import CodeMirror from '@uiw/react-codemirror';
import { useCallback } from 'react';

/**
 * The authoring surface. CodeMirror is loaded client-side only (it touches
 * `document` at module scope), which is why the Build panel imports this
 * through `next/dynamic` with `ssr: false`.
 */
export function CodeEditor({
  value,
  onChange,
  onRun,
  height,
}: {
  value: string;
  onChange: (v: string) => void;
  onRun: () => void;
  height: string;
}) {
  const handleKey = useCallback(
    (e: React.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        onRun();
      }
    },
    [onRun],
  );

  return (
    <div onKeyDown={handleKey} className="h-full overflow-hidden text-[12px]">
      <CodeMirror
        value={value}
        height={height}
        theme={oneDark}
        extensions={[javascript()]}
        onChange={onChange}
        basicSetup={{
          lineNumbers: true,
          foldGutter: false,
          highlightActiveLine: true,
          bracketMatching: true,
          closeBrackets: true,
          autocompletion: false,
          highlightSelectionMatches: false,
        }}
      />
    </div>
  );
}
