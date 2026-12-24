import ProductHubPage from '@/src/components/dashboard/ProductHubPage';

export default async function LegacyProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ProductHubPage legacyId={id} />;
}
