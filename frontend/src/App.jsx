import { useState } from 'react';
import { Container, Box, Typography, Tabs, Tab } from '@mui/material';
import SettingsIcon from '@mui/icons-material/Settings';
import MainPage from './components/MainPage';
import FraudPage from './components/FraudPage';
import AfHistoryPage from './components/AfHistoryPage';
import NbkiSettingsPage from './components/NbkiSettingsPage';

export default function App() {
  const [currentPage, setCurrentPage] = useState('main');

  return (
    <Box
      sx={{
        minHeight: '100vh',
        backgroundColor: '#f5f6f7',
      }}
    >
      <Box
        sx={{
          background: 'white',
          color: 'rgba(0,0,0,0.87)',
          py: 3,
          mb: 3,
          boxShadow: '0 2px 8px rgba(15,20,25,0.06)',
        }}
      >
        <Container maxWidth="md">
          <Box sx={{ display: 'grid', gridTemplateColumns: 'auto 1fr auto', alignItems: 'center', gap: 2, mb: 1 }}>
            <Box
              component="img"
              src="/logo.png"
              alt="Venets Bank"
              sx={{ height: 50, objectFit: 'contain' }}
            />
            <Typography variant="h4" sx={{ fontWeight: 700, justifySelf: 'center', textAlign: 'center' }}>
              Сервис отправки в НБКИ
            </Typography>
            <Box sx={{ width: 50 }} />
          </Box>
          <Box sx={{ borderBottom: 1, borderColor: 'divider', mb: 3 }}>
            <Tabs
              value={currentPage}
              onChange={(_, value) => setCurrentPage(value)}
              centered
              textColor="primary"
              indicatorColor="primary"
            >
              <Tab value="main" label="Отправка НБКИ" />
              <Tab value="fraud" label="Отправка информации о мошенничестве" />
              <Tab value="af-history" label="История AF" />
              <Tab
                value="nbki-settings"
                label="Настройки НБКИ"
                icon={
                  <SettingsIcon
                    className="settings-gear"
                    fontSize="small"
                    sx={{ transition: 'transform 0.4s ease' }}
                  />
                }
                iconPosition="start"
                sx={{ '&:hover .settings-gear': { transform: 'rotate(90deg)' } }}
              />
            </Tabs>
          </Box>
        </Container>
      </Box>

      <Container maxWidth="md" sx={{ pb: 4 }}>
        <Box sx={{ display: currentPage === 'main' ? 'block' : 'none' }}>
          <MainPage active={currentPage === 'main'} />
        </Box>
        <Box sx={{ display: currentPage === 'fraud' ? 'block' : 'none' }}>
          <FraudPage active={currentPage === 'fraud'} />
        </Box>
        <Box sx={{ display: currentPage === 'af-history' ? 'block' : 'none' }}>
          <AfHistoryPage />
        </Box>
        <Box sx={{ display: currentPage === 'nbki-settings' ? 'block' : 'none' }}>
          <NbkiSettingsPage />
        </Box>
      </Container>
    </Box>
  );
}
