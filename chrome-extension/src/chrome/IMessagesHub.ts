import IPortManager, { IPort, PortHandlers } from "./IPort"

type MessageHandlers = { [key: string]: Pick<IPortManager, 'handle'> }

interface IMessagesHub {
    connect(tabId: number, portName: string, handlers: PortHandlers): IPort
    listen(handlers: MessageHandlers): void
}

export default IMessagesHub
export {
    MessageHandlers
}
