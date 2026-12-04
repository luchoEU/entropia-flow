import { Fragment, isValidElement, JSX } from 'react';
import { VNode, VNodeData, h } from 'snabbdom';

// Function to recursively convert a React element to a Snabbdom VNode
function reactElementToVNode(reactElement: JSX.Element, parentSvg = false): VNode | null {
  if (!reactElement) {
    return null;
  } else if (typeof reactElement === 'string' || typeof reactElement === 'number') {
    return reactElement;
  }

  const { type, props } = reactElement;
  const children = props.children || [];
  const isSvg = type === 'svg' || parentSvg;

  if (typeof type === 'function') {
    // TODO: If it's a functional component, render it and recursively convert the result
    return h('func')
  }
  
  // Convert props from React to Snabbdom format
  const snabbdomProps: VNodeData = {
    props: { ...props },
    attrs: {},
    style: props.style
  };
  if (snabbdomProps.props) {
    delete snabbdomProps.props.children;
    delete snabbdomProps.props.style;
    for (const [name, value] of Object.entries(snabbdomProps.props)) {
      if (isSvg || (type === 'input' && name === 'list') || name.startsWith('data-') || name.startsWith('aria-')) {
        snabbdomProps.attrs![name === 'className' ? 'class' : name] = value as string;
        delete snabbdomProps.props[name];
      }
    }

    // Convert inner HTML
    if (props.dangerouslySetInnerHTML) {
      snabbdomProps.props.innerHTML = props.dangerouslySetInnerHTML.__html;
      delete snabbdomProps.props.dangerouslySetInnerHTML;
    }
  }

  // Convert children recursively
  const convertChildren = (child: any): any[] => {
    if (Array.isArray(child)) return child.flatMap(convertChildren);
    if (isValidElement(child) && child.type === Fragment) {
      return convertChildren((child.props as { children?: any }).children);
    }
    const converted = reactElementToVNode(child, isSvg && type !== 'foreignObject' && type !== 'foreignobject');
    return converted === null ? [] : [converted];
  };
  const snabbdomChildren = convertChildren(children);

  // Create Snabbdom VNode
  return h(type, snabbdomProps, snabbdomChildren);
}

export default reactElementToVNode
