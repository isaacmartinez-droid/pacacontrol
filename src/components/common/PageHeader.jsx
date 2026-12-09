import Topbar from '../layout/Topbar'

function PageHeader({ title, description, backTo = '/', eyebrow, actions }) {
  return <Topbar eyebrow={eyebrow} title={title} description={description} backTo={backTo} actions={actions} />
}

export default PageHeader
