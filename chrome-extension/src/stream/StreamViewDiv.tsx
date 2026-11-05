import React, { JSX } from 'react';
import { StreamRenderSingle } from './data';
import { renderHtmlTemplate, renderCssTemplate } from './template';
import { parseHtmlToReact } from './domParser';
import { prepareOwnedVirtual } from './ownedVirtual';

const MIN_SIZE = 30

const StreamViewDiv = ({ id, single, size, scale, uncontrolledInputs }: {
    id: string,
    single: StreamRenderSingle,
    size?: { width: number, height: number },
    scale?: number
    uncontrolledInputs?: boolean
}): JSX.Element => {

    const { data, layout } = prepareOwnedVirtual(id, single);
    const variables = data
    const html = layout.htmlTemplate && renderHtmlTemplate(layout.htmlTemplate, variables);
    const css = layout.cssTemplate && renderCssTemplate(layout.cssTemplate, variables);

    const px = (n: number): string => `${Math.max(n, MIN_SIZE)}px`;
    const containerStyle: React.CSSProperties = size ? { width: px(size.width), height: px(size.height) } : { }
    const contentStyle: React.CSSProperties = { position: 'absolute', overflow: 'hidden', zIndex: 1, width: 'max-content', height: 'max-content' }
    if (scale) {
        containerStyle.transform = `scale(${scale})`
        containerStyle.transformOrigin = 'top left'
    }

    return <div id={id} style={containerStyle}>
        <div className={'layout-root'} style={contentStyle}>
            {html ? parseHtmlToReact(html, uncontrolledInputs) : null}
        </div>
        { css && <style dangerouslySetInnerHTML={{ __html: css }} /> }
    </div>
};

export default StreamViewDiv
