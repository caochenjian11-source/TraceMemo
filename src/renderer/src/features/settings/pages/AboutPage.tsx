export function AboutPage(_props:{onNotice:(message:string)=>void}){
 return <div className="settings-page"><header className="settings-page-header"><h1>关于</h1></header>
 <div className="settings-page-scroll"><h2>TraceMemo · 客户服务工作台</h2>
 <p>基于 TraceMemo 开源项目定制，保留原项目的版权及许可声明。</p>
 <p>当前使用本地构建。软件更新由项目维护者手动管理。</p>
 <p>监控命中和 AI 总结用于核对原始记录，不计分、不排名。</p>
 </div></div>
}
