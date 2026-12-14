import clsx from 'clsx'
import { useEffect, useState } from 'react'
import { android } from '../../app/android.js'
import { useTranslate } from '../../i18n/index.js'
import { desktop } from '../../desktop/bridge.js'
import { useText } from '../../elsewhere/text.js'
import { formatSize, useUploads } from '../../services/attachments.js'
import { Modal } from '../base/Modal.js'
import { loadFile, reportStorageError } from '../../services/chat/db.js'
import {
  ensureRemoteAttachmentDownloaded,
  isRemoteAttachmentAvailable,
} from '../../elsewhere/sync/attachmentLoader.js'
import { addDraftFiles } from '../../services/chat/drafts.js'
import { useChatStore } from '../../services/chat/store.js'
import type { FileAttachment } from '../../services/chat/types.js'
import { useSettings } from '../../services/settings.js'
import { IconPhotoErrorFill20, IconRefreshOutline16 } from '../base/icons.js'
import { Tooltip } from '../base/Tooltip.js'
import { AndroidImageViewer } from '../files/AndroidImageViewer.js'
import { FileCard } from '../files/FileCard.js'
import { ensureApiKey } from '../settings/settingsDialogState.js'
import styles from './MessageFile.module.css'

type FileSource = { blob: Blob; url: string }
const TEXT_LIMIT = 256 * 1024

const AttachmentDialog = ({ file, source, onClose }: {
  file: FileAttachment
  source: FileSource
  onClose: () => void
}) => {
  const tx = useText()
  const [text, setText] = useState<string>()
  const [imageFailed, setImageFailed] = useState(false)
  const { blob, url } = source
  useEffect(() => {
    if (file.isImage || !/\.(txt|md|csv|json|log|tsv)$/i.test(file.name)) {
      return
    }
    let mounted = true
    void blob.slice(0, TEXT_LIMIT).text().then((value) => {
      if (mounted) {
        setText(value)
      }
    }).catch(() => {})
    return () => { mounted = false }
  }, [blob, file.isImage, file.name])

  return (
    <Modal
      title={<span className={styles.fileName} title={file.name}>{file.name}</span>}
      closable
      className={styles.attachmentDialog}
      onClose={onClose}
      footer={
        <>
          <span className={styles.fileSize}>{formatSize(blob.size)}</span>
          <a className={styles.saveFile} href={url} download={file.name}>
            {tx('保存到电脑', 'Save to computer')}
          </a>
        </>
      }
    >
      {file.isImage && !imageFailed ? (
        <img className={styles.original} src={url} alt={file.name} onError={() => setImageFailed(true)} />
      ) : text !== undefined ? (
        <>
          <pre className={styles.plainText}>{text}</pre>
          {blob.size > TEXT_LIMIT ? tx('只预览前 256 KB，保存后可查看全文。', 'Preview limited to 256 KB. Save for the full text.') : null}
        </>
      ) : tx('请先保存文件，再用电脑上的应用打开。', 'Save the file to open it in an app on your computer.')}
    </Modal>
  )
}

/** 读取本地原件并生成预览地址；本地缺失且远端存在时按需懒加载。 */
const useFileSource = (id: string) => {
  const [fileSource, setFileSource] = useState<{
    id: string
    source: FileSource | null
    downloading: boolean
  }>()
  const [reloadNonce, setReloadNonce] = useState(0)

  useEffect(() => {
    const onReady = (event: Event) => {
      const readyId = (event as CustomEvent<{ fileId?: string }>).detail?.fileId
      if (readyId === id) {
        setReloadNonce((n) => n + 1)
      }
    }
    window.addEventListener('elsewhere-sync-file-ready', onReady)
    return () => window.removeEventListener('elsewhere-sync-file-ready', onReady)
  }, [id])

  useEffect(() => {
    let objectUrl: string | null = null
    let cancelled = false
    void loadFile(id)
      .then((blob) => {
        if (cancelled) {
          return
        }
        if (blob) {
          objectUrl = URL.createObjectURL(blob)
          setFileSource({ id, source: { blob, url: objectUrl }, downloading: false })
          return
        }
        const canFetchRemote = isRemoteAttachmentAvailable(id)
        setFileSource({ id, source: null, downloading: canFetchRemote })
        if (canFetchRemote) {
          void ensureRemoteAttachmentDownloaded(id).then((ok) => {
            if (!cancelled && !ok) {
              setFileSource({ id, source: null, downloading: false })
            }
          })
        }
      })
      .catch((error: unknown) => {
        reportStorageError('read message attachment')(error)
        if (!cancelled) {
          setFileSource({ id, source: null, downloading: false })
        }
      })
    return () => {
      cancelled = true
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl)
      }
    }
  }, [id, reloadNonce])

  return fileSource?.id === id
    ? { source: fileSource.source, downloading: fileSource.downloading }
    : { source: undefined, downloading: false }
}

/** 历史或失效附件的补传状态：只在还没有 serverId 时显示 */
const useUploadState = (file: FileAttachment) =>
  useUploads((state) => {
    if (file.serverId) {
      return null
    }
    const task = state.tasks[file.id]
    return task?.status === 'uploading' || task?.status === 'error' ? task : null
  })

/**
 * 消息里的附件：
 * - 图片：纯图片显示 120×120 缩略图，与文件混排时为 64×64；上传中显示 loading 蒙层，
 *   上传失败显示品牌色描边 + 中心重试图标（可重试）或 photo-error 图标（不可重试）。
 * - 文件：显示文件卡片。
 */
export const MessageFile = ({
  sessionId,
  file,
  onRetry,
}: {
  sessionId: string
  file: FileAttachment
  /** 本条消息补传失败且可重试时提供 */
  onRetry: (() => void) | null
}) => {
  const t = useTranslate()
  const tx = useText()
  const { source, downloading } = useFileSource(file.id)
  const url = source?.url
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const [viewedUrl, setViewedUrl] = useState<string>()
  const dialog = desktop && source && viewedUrl === source.url ? (
    <AttachmentDialog key={viewedUrl} file={file} source={source} onClose={() => setViewedUrl(undefined)} />
  ) : null
  const upload = useUploadState(file)
  const uploading = upload?.status === 'uploading'
  const failed = upload?.status === 'error'
  const retryable = failed && upload.retryable
  const errorText = failed ? t(upload.error.key, upload.error.params) : undefined

  const retry = retryable ? onRetry : null

  if (file.isImage && (source !== null || downloading)) {
    const preview = url ? (
      failedUrl === url ? (
        <span className={styles.failedIcon} role="img" aria-label={file.name}>
          <IconPhotoErrorFill20 />
        </span>
      ) : (
        <img src={url} alt={file.name} onError={() => setFailedUrl(url)} />
      )
    ) : null

    // 上传中先在蒙层下显示本地原件。
    if (uploading) {
      return (
        <div className={clsx(styles.image, styles.imageThumb)} title={file.name}>
          {preview}
          <div className={styles.overlay}>
            <span className={styles.spinner} />
          </div>
        </div>
      )
    }

    if (downloading && !url) {
      return (
        <div className={clsx(styles.image, styles.imageThumb)} title={file.name}>
          <div className={styles.overlay}>
            <span className={styles.spinner} />
          </div>
        </div>
      )
    }

    // 「上传失败」只显示状态，其余原因写在图片底部的渐变上
    const reason =
      errorText && errorText !== t('uploadFileStatusFailed') ? (
        <span className={styles.reason}>{errorText}</span>
      ) : null

    // 上传失败不可重试：保留缩略图，底部渐变显示原因
    if (failed && !retry) {
      return (
        <div
          className={clsx(styles.image, styles.imageThumb)}
          title={errorText}
          aria-label={errorText}
        >
          {preview ?? (
            <span className={styles.failedIcon}>
              <IconPhotoErrorFill20 />
            </span>
          )}
          {reason}
        </div>
      )
    }

    // 上传失败可重试：缩略图 + 红色描边 + 蒙层重试图标，原因在底部
    if (failed && retry) {
      const retryLabel = t('uploadRetry', { message: errorText ?? t('uploadFileStatusFailed') })
      return (
        <Tooltip content={retryLabel}>
          <button
            type="button"
            className={clsx(styles.image, styles.imageThumb, styles.retryImage)}
            aria-label={retryLabel}
            onClick={retry}
          >
            {preview}
            <div className={clsx(styles.overlay, styles.retryOverlay)}>
              <IconRefreshOutline16 />
            </div>
            {reason}
          </button>
        </Tooltip>
      )
    }

    if (android && source) {
      if (failedUrl === source.url) {
        return <div className={styles.image}>{preview}</div>
      }
      return (
        <>
          <button
            className={clsx(styles.image, styles.imageThumb)}
            type="button"
            title={file.name}
            onClick={() => setViewedUrl(source.url)}
          >
            {preview}
          </button>
          {viewedUrl === source.url ? (
            <AndroidImageViewer
              blob={source.blob}
              name={file.name}
              source={source.url}
              canDownload
              onClose={() => setViewedUrl(undefined)}
              onConfirm={(cropped) => {
                if (useChatStore.getState().importingHistory || !ensureApiKey(true)) {
                  setViewedUrl(undefined)
                  return null
                }
                const error = addDraftFiles(
                  sessionId,
                  [cropped],
                  useSettings.getState().apiKey ?? ''
                )
                if (!error) {
                  setViewedUrl(undefined)
                  window.dispatchEvent(
                    new CustomEvent('android-focus-composer', { detail: sessionId })
                  )
                }
                return error
              }}
            />
          ) : null}
        </>
      )
    }

    if (desktop && url) {
      return (
        <>
          <button type="button" className={clsx(styles.image, styles.imageThumb)}
            title={file.name} onClick={() => setViewedUrl(url)}>
            {preview}
          </button>
          {dialog}
        </>
      )
    }

    return url ? (
      <a
        className={clsx(styles.image, styles.imageThumb)}
        href={url}
        target="_blank"
        rel="noreferrer"
        title={file.name}
      >
        {preview}
      </a>
    ) : (
      // 原件还没加载出来（极短暂）
      <div className={styles.image} />
    )
  }

  const missing = desktop && source === null && !downloading && !upload
  return (
    <>
      <FileCard
        name={file.name}
        size={file.size}
        status={uploading || downloading ? 'uploading' : failed ? 'error' : 'done'}
        error={errorText}
        statusLabel={missing ? tx('本机没有原件，请在原设备同步附件后重试。', 'Sync the original file from your other device first.') : undefined}
        onRetry={retry ?? undefined}
        onOpen={
          !android && url && !upload
            ? () => desktop ? setViewedUrl(url) : window.open(url, '_blank', 'noreferrer')
            : undefined
        }
      />
      {dialog}
    </>
  )
}
