import { createBrowserRouter, Navigate, Outlet } from 'react-router';
import { Layout } from './components/Layout';
import { Loading, ErrorBox } from './components/ui';
import { MeProvider, useMeQuery } from './session';
import { Login } from './pages/Login';
import { MfaVerify } from './pages/MfaVerify';
import { FirstAccess } from './pages/FirstAccess';
import { Monitoring } from './pages/Monitoring';
import { Stations } from './pages/Stations';
import { StationNew } from './pages/StationNew';
import { StationDetail } from './pages/StationDetail';
import { Sessions } from './pages/Sessions';
import { SessionDetail } from './pages/SessionDetail';
import { Merchants } from './pages/Merchants';
import { MerchantDetail } from './pages/MerchantDetail';
import { Users } from './pages/Users';
import { UserDetail } from './pages/UserDetail';
import { NotFound } from './pages/NotFound';

/** Área logada: exige sessão e configuração inicial concluída. */
function RequireSession() {
  const { data: me, isPending, error } = useMeQuery();
  if (isPending) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  if (!me) return <Navigate to="/login" replace />;
  if (me.pendingSetup) return <Navigate to="/primeiro-acesso" replace />;
  return (
    <MeProvider me={me}>
      <Layout>
        <Outlet />
      </Layout>
    </MeProvider>
  );
}

export const router = createBrowserRouter([
  { path: '/login', element: <Login /> },
  { path: '/verificacao', element: <MfaVerify /> },
  { path: '/primeiro-acesso', element: <FirstAccess /> },
  {
    path: '/',
    element: <RequireSession />,
    children: [
      { index: true, element: <Monitoring /> },
      { path: 'carregadores', element: <Stations /> },
      { path: 'carregadores/novo', element: <StationNew /> },
      { path: 'carregadores/:id', element: <StationDetail /> },
      { path: 'sessoes', element: <Sessions /> },
      { path: 'sessoes/:id', element: <SessionDetail /> },
      { path: 'estabelecimentos', element: <Merchants /> },
      { path: 'estabelecimentos/:id', element: <MerchantDetail /> },
      { path: 'usuarios', element: <Users /> },
      { path: 'usuarios/:id', element: <UserDetail /> },
      { path: '*', element: <NotFound /> },
    ],
  },
]);
