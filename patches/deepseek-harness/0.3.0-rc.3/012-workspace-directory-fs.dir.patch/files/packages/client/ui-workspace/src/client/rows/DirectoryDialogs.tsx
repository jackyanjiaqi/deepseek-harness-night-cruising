/** Night Cruising directory-tree operation dialogs, keyed by their captured request. */
import { useCallback, useRef, useState } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { DirectoryActionRequest, WorkspaceBrowserProps } from '../contract/slots.ts'
import type { WorkspaceFsRemoval } from '../workspace-fs.ts'
import css from './WorkspaceBrowser.module.css'

type Props = Pick<WorkspaceBrowserProps, 'settleDirectoryAction' | 't' | 'mkdirDirectory' | 'removeDirectory'> & {
  request: DirectoryActionRequest
  /** Start a Session inside a freshly created directory (the compound action). */
  startSessionInDirectory: (path: string) => void
}

/**
 * One dialog for both directory operations. Creating asks for a name; removing
 * runs the bridge's challenge first and only deletes once the user has seen
 * the entry count and confirmed with the single-use token.
 * @param props - captured request, the bridge, and the dismissal callback.
 * @returns the active dialog, or null when no request is pending.
 */
export function DirectoryDialogs({ request, mkdirDirectory, removeDirectory, settleDirectoryAction, startSessionInDirectory, t }: Props) {
  const composingRef = useRef(false)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [challenge, setChallenge] = useState<{ entryCount: number; token: string } | null>(null)
  const trimmed = draft.trim()
  const close = useCallback((): void => {
    if (busy) return
    settleDirectoryAction()
    setError(null)
    setChallenge(null)
    setDraft('')
  }, [busy, settleDirectoryAction])

  const submit = useCallback((): void => {
    if (busy) return
    setBusy(true)
    setError(null)
    const failure = (reason: unknown): void => {
      setBusy(false)
      setError(reason instanceof Error ? reason.message : String(reason))
    }
    if (request.action === 'mkdir' || request.action === 'mkdir-session') {
      if (trimmed === '') return
      void mkdirDirectory(request.root, request.path, trimmed)
        .then((created) => {
          settleDirectoryAction()
          setDraft('')
          // The compound action starts a Session inside the directory it just
          // created; the caller owns that second step.
          if (request.action === 'mkdir-session') startSessionInDirectory(created)
        })
        .catch(failure)
      return
    }
    void removeDirectory(request.root, request.path, challenge?.token)
      .then((result: WorkspaceFsRemoval) => {
        if ('needsConfirm' in result) {
          setChallenge({ entryCount: result.entryCount, token: result.token })
          setBusy(false)
          return
        }
        settleDirectoryAction()
      })
      .catch(failure)
  }, [busy, challenge, mkdirDirectory, removeDirectory, request.action, request.path, request.root, settleDirectoryAction, startSessionInDirectory, trimmed])

  const blocked = busy || (request.action === 'mkdir' && trimmed === '')
  return (
    <Modal
      open
      onClose={close}
      closeLabel={t('close')}
      title={request.action === 'mkdir' ? t('dialog.directory.mkdir.title') : t('dialog.directory.remove.title')}
      {...request.action === 'mkdir'
        ? {}
        : { description: challenge === null
          ? t('dialog.directory.remove.desc', { name: request.displayTitle })
          : t('dialog.directory.remove.count', { name: request.displayTitle, count: challenge.entryCount }) }}
      footer={(
        <>
          <Button variant="outline" disabled={busy} onClick={close}>{t('cancel')}</Button>
          <Button
            variant="outline"
            className={css.deleteAction}
            disabled={blocked}
            onClick={submit}
          >
            {request.action === 'mkdir' ? t('dialog.directory.mkdir.create') : t('dialog.directory.remove.confirm')}
          </Button>
        </>
      )}
    >
      {request.action === 'mkdir' && (
        <input
          className={css.renameInput}
          value={draft}
          aria-label={t('dialog.directory.mkdir.field')}
          data-modal-autofocus
          disabled={busy}
          onFocus={(e) => { e.target.select() }}
          onChange={(e) => { setDraft(e.target.value); setError(null) }}
          onCompositionStart={() => { composingRef.current = true }}
          onCompositionEnd={() => { composingRef.current = false }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !composingRef.current) {
              e.preventDefault()
              submit()
            }
          }}
        />
      )}
      {busy && <div className={css.deleteStatus} role="status">{t('dialog.directory.pending')}</div>}
      {error !== null && <div className={css.renameError} role="alert">{error}</div>}
    </Modal>
  )
}