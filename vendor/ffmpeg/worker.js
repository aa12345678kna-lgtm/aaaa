self.onmessage = ({ data }) => {
  if (data?.type === 'ping') self.postMessage({ type: 'pong' });
};
