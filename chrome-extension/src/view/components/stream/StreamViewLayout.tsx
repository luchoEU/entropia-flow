import React, { useEffect, useLayoutEffect, useRef, useState } from "react"
import ReactDOM from "react-dom"
import { StreamRenderSingle, StreamRenderSize } from "../../../stream/data"
import { getDefaultStore } from "jotai"
import { streamActionAtom } from "../../application/atoms/streamActions"
import { setupRefinedCalculator } from "../../../stream/refinedCalculator"
import StreamViewDiv from "../../../stream/StreamViewDiv"
import useBackground from "../hooks/UseBackground"
import { executeStreamClickAction } from "../../application/helpers/streamClick"
import { Component, traceError } from "../../../common/trace"

const StreamViewLayout = ({ id, layoutId, single, scale }: {
    id: string
    layoutId: string
    single: StreamRenderSingle,
    scale?: number
}) => {
    const shadowRootRef = useRef<HTMLDivElement>(null);

    const [shadowReady, setShadowReady] = useState(false);
    const [size, setSize] = useState<StreamRenderSize | undefined>();


    // Attach shadow root
    useEffect(() => {
        if (shadowRootRef.current && !shadowRootRef.current.shadowRoot) {
            shadowRootRef.current.attachShadow({ mode: 'open' });
            setShadowReady(true);
        }
    }, []);

    // Attach click listeners via event delegation on the shadow root
    useEffect(() => {
        const root = shadowRootRef.current?.shadowRoot;
        if (!root) return;

        const handleClick = (e: MouseEvent) => {
            const target = e.target as HTMLElement;
            const clickable = target.closest('[data-click]') as HTMLElement | null;
            if (clickable?.dataset?.click) {
                executeStreamClickAction(clickable.dataset.click);
            }
        };

        root.addEventListener('click', handleClick);
        return () => {
            root.removeEventListener('click', handleClick);
        };
    }, [shadowReady]);

    useLayoutEffect(() => {
        const root = shadowRootRef.current?.shadowRoot;
        if (root) setupRefinedCalculator(root, layoutId, single.data.inventoryMarkups as any, async (name, value, unit) => {
            const result = await getDefaultStore().set(streamActionAtom, { type: "markup", name, value, unit: unit as "%" | "/k" | "+" });
            if ('error' in result) throw new Error(result.error);
        });
    }, [shadowReady, single, layoutId]);

    // Measure layout size after rendering
    useEffect(() => {
        if (!shadowReady) return;

        const timeout = setTimeout(() => {
            const contentRect = shadowRootRef.current?.shadowRoot?.querySelector('.layout-root')?.getBoundingClientRect();
            if (contentRect) {
                const newWidth = contentRect.width;
                const newHeight = contentRect.height;
                setSize(prev => {
                    if (prev && prev.width === newWidth && prev.height === newHeight) {
                        return prev;
                    }
                    return { width: newWidth, height: newHeight };
                });
            }
        }, 0); // delay to wait for DOM paint

        return () => clearTimeout(timeout);
    }, [shadowReady, single, scale]);

    useBackground(single.layout?.backgroundType, id, shadowRootRef.current?.shadowRoot, size);

    if (!single.layout) {
        traceError(Component.StreamBackground, `Layout not found for layoutId: ${layoutId}`);
        return <div>Layout not found</div>;
    }

    const children = <StreamViewDiv id={id} size={size} single={{ ...single, data: single.data }} scale={scale} />

    const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
        const target = e.target as HTMLElement;
        if (target?.dataset?.click) {
            executeStreamClickAction(target.dataset.click);
        }
    };

    return (
        <div {...(!size && { style: { visibility: 'hidden' }})} ref={shadowRootRef} onClick={handleClick}>
            {shadowReady && shadowRootRef.current?.shadowRoot &&
                ReactDOM.createPortal(children, shadowRootRef.current.shadowRoot)}
        </div>
    );
};

export default StreamViewLayout;
