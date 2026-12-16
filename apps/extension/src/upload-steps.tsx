export function UploadSteps({ message }: { message: string }) {
  const stage = /同步草稿/.test(message) ? 4 : /设置封面/.test(message) ? 3 :
    /创建草稿/.test(message) ? 2 : /素材|mermaid/.test(message) ? 1 : 0;
  return <div className="gd-x-steps" aria-label="X 草稿上传进度">
    {['准备','素材','建稿','封面','回执'].map((label,i) =>
      <span key={label} aria-current={i===stage?'step':undefined}
        className={i<stage?'is-past':i===stage?'is-now':''}>{label}</span>)}
  </div>;
}
