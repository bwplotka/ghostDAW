import {int} from "@opendaw/lib-std"

export namespace GhostRenderer {
    export const paintOverlay = (context: CanvasRenderingContext2D,
                                 x0: int,
                                 width: int,
                                 labelHeight: number,
                                 height: int,
                                 dpr: number,
                                 muted: boolean): void => {
        const strokeWidth = Math.max(1, Math.round(1.5 * dpr))
        const inset = strokeWidth / 2
        const strokeColor = muted ? "rgba(160, 185, 200, 0.55)" : "rgba(105, 225, 255, 0.9)"
        const tintColor = muted ? "rgba(160, 185, 200, 0.06)" : "rgba(105, 225, 255, 0.1)"
        context.save()
        context.fillStyle = tintColor
        context.fillRect(x0, labelHeight, width, height - labelHeight)
        context.strokeStyle = strokeColor
        context.lineWidth = strokeWidth
        context.setLineDash([4 * dpr, 3 * dpr])
        context.strokeRect(x0 + inset, inset, Math.max(0, width - strokeWidth), Math.max(0, height - strokeWidth))
        context.setLineDash([])
        const badgeText = "GHOST"
        const badgeFont = Math.max(7, Math.round(8 * dpr))
        context.font = `700 ${badgeFont}px sans-serif`
        const textWidth = context.measureText(badgeText).width
        const padX = 4 * dpr
        const badgeWidth = textWidth + padX * 2
        if (width >= badgeWidth + 16 * dpr) {
            const badgeHeight = Math.max(labelHeight - 4 * dpr, badgeFont + 2 * dpr)
            const badgeX = x0 + width - badgeWidth - 3 * dpr
            const badgeY = (labelHeight - badgeHeight) / 2
            context.fillStyle = muted ? "rgba(160, 185, 200, 0.3)" : "rgba(105, 225, 255, 0.25)"
            context.fillRect(badgeX, badgeY, badgeWidth, badgeHeight)
            context.fillStyle = strokeColor
            context.textBaseline = "middle"
            context.fillText(badgeText, badgeX + padX, badgeY + badgeHeight / 2)
        }
        context.restore()
    }
}
