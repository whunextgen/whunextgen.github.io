import * as React from "react"

const QUERY = "(max-width: 767px)"

// 第一次渲染就按实际宽度定：先按电脑画一遍，手机上宽的内容会把页面撑大，再量到的宽度就不对了
export function useIsMobile() {
  const [isMobile, setIsMobile] = React.useState(() => window.matchMedia(QUERY).matches)

  React.useEffect(() => {
    const mql = window.matchMedia(QUERY)
    const onChange = () => setIsMobile(mql.matches)
    mql.addEventListener("change", onChange)
    onChange()
    return () => mql.removeEventListener("change", onChange)
  }, [])

  return isMobile
}
