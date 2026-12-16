import * as React from 'react'
export function ComplaintAnalysis({ text, model }: { text: string; model: string }) {
  const [result, setResult] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  async function run() {
    if (model === '尚未配置') {
      setResult('请先在「设置 → AI 模型」配置默认模型。')
      return
    }
    if (
      !window.confirm('将这条消息的正文或语音转写发送给 ' + model + ' 进行复核？不会附带上下文。')
    )
      return
    setBusy(true)
    try {
      const res = await window.api.analyzeComplaint(text)
      setResult(res.success && res.data ? res.data : res.error || '未取得复核结果')
    } catch {
      setResult('AI 复核失败，请检查模型和角色配置。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div style={{ marginTop: 12 }}>
      <button disabled={busy || !text.trim()} onClick={run}>
        {busy ? '复核中…' : 'AI 复核'}
      </button>
      {result && (
        <div className="qc-context" role="status">
          <b>AI 参考意见</b>
          {'\n'}
          {result}
        </div>
      )}
    </div>
  )
}
