import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/use-toast';
import { Upload, Palette, Image as ImageIcon, Loader2, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useBranding, useUpdateSchool } from '@/hooks/queries';
import { compressImage } from '@/lib/utils';

export default function SchoolBrandingSettings() {
  const { user } = useAuth();
  const { toast } = useToast();
  
  const { data: brandingData, isLoading: loading } = useBranding();
  const updateSchoolMutation = useUpdateSchool();

  const [branding, setBranding] = useState({
    logo_url: '',
    name: ''
  });
  const [uploading, setUploading] = useState<'logo' | 'icon' | null>(null);

  useEffect(() => {
    if (brandingData) {
      setBranding({
        logo_url: brandingData.logo_url || '',
        name: brandingData.name || ''
      });
    }
  }, [brandingData]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>, type: 'logo' | 'icon') => {
    try {
      if (!e.target.files || e.target.files.length === 0) return;
      if (!user?.schoolId) return;
      
      const file = e.target.files[0];
      setUploading(type);

      // ✅ Optimization: Compress image before upload
      const compressedBlob = await compressImage(file, 800, 0.7);
      const finalFile = new File([compressedBlob], file.name, { type: 'image/jpeg' });

      const fileExt = 'jpg'; // We compress to jpeg
      const timestamp = Date.now();
      const fileName = `${user.schoolId}_${type}_${timestamp}.${fileExt}`;
      const filePath = `${fileName}`;

      const { error: uploadError } = await supabase.storage
        .from('school_assets')
        .upload(filePath, finalFile, {
          cacheControl: '31536000',
          upsert: true
        });

      if (uploadError) throw uploadError;

      const { data } = supabase.storage.from('school_assets').getPublicUrl(filePath);
      const finalUrl = `${data.publicUrl}?v=${timestamp}`;
      
      setBranding(prev => ({ ...prev, [`${type}_url`]: finalUrl }));
      toast({ title: 'تم رفع الصورة بنجاح', description: 'تم استلام الشعار الجديد، يرجى الحفظ لتأكيد التغيير.' });
    } catch (error: any) {
       toast({ title: 'خطأ', description: error.message, variant: 'destructive' });
    } finally {
       setUploading(null);
    }
  };

  const saveSettings = async () => {
    if (!user?.schoolId) return;
    try {
      await updateSchoolMutation.mutateAsync({ 
        id: user.schoolId, 
        name: branding.name,
        logo_url: branding.logo_url 
      });
      toast({ title: 'تم الحفظ بنجاح', description: 'تم تحديث هوية المدرسة البصرية.' });
    } catch (error: any) {
      toast({ title: 'خطأ', description: error.message, variant: 'destructive' });
    }
  };

  if (loading) return (
    <div className="flex flex-col items-center justify-center py-12 gap-3 bg-white dark:bg-slate-900 rounded-2xl sm:rounded-3xl border border-slate-100 dark:border-slate-800">
      <div className="w-8 h-8 border-4 border-slate-100 border-t-indigo-600 rounded-full animate-spin" />
      <p className="text-slate-400 font-bold text-xs">جاري استرجاع إعدادات الهوية...</p>
    </div>
  );

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-2xl sm:rounded-3xl shadow-sm overflow-hidden text-right" dir="rtl">
      <div className="p-5 sm:p-6 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-indigo-50 dark:bg-indigo-950/30 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <Palette className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">الهوية البصرية للمدرسة</h2>
            <p className="text-xs font-medium text-slate-400 mt-0.5">إدارة الاسم الرسمي وشعار المدرسة الظاهر في التقارير وكشوف الدرجات</p>
          </div>
        </div>

        <Button
          onClick={saveSettings}
          disabled={updateSchoolMutation.isPending}
          className="w-full sm:w-auto bg-slate-900 hover:bg-indigo-600 text-white font-black px-5 rounded-xl h-10 shadow-sm transition-all gap-2 text-xs shrink-0"
        >
          {updateSchoolMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          حفظ الهوية الجديدة
        </Button>
      </div>

      <div className="p-5 sm:p-6 grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
        <div className="md:col-span-7 space-y-2.5">
          <label className="block text-xs font-black text-slate-700 dark:text-slate-200">
            الاسم الرسمي للمدرسة
          </label>
          <input
            type="text"
            value={branding.name}
            onChange={(e) => setBranding(prev => ({ ...prev, name: e.target.value }))}
            placeholder="مثال: مدارس الأوائل الأهلية"
            className="w-full h-11 px-4 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold text-sm sm:text-base text-slate-900 dark:text-white focus:bg-white focus:border-indigo-400 outline-none transition-all placeholder:text-slate-400"
          />
          <p className="text-[11px] font-medium text-slate-400 leading-relaxed">
            سيظهر هذا الاسم مع الشعار في ترويسة التقارير المدرسية، كشوف الدرجات المصدرة، وواجهات الدخول.
          </p>
        </div>

        <div className="md:col-span-5 space-y-2.5">
          <label className="block text-xs font-black text-slate-700 dark:text-slate-200">
            شعار المدرسة (Logo)
          </label>
          <div className="p-4 border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-2xl bg-slate-50/70 dark:bg-slate-800/40 flex flex-col items-center gap-3">
            {branding.logo_url ? (
              <img
                src={branding.logo_url}
                alt="Logo"
                className="h-20 max-w-full object-contain rounded-lg"
                onError={(e) => {
                  (e.target as HTMLImageElement).style.display = 'none';
                  setBranding(prev => ({ ...prev, logo_url: '' }));
                }}
              />
            ) : (
              <div className="flex flex-col items-center gap-1.5 py-2 text-slate-400">
                <ImageIcon className="w-8 h-8 opacity-50" />
                <p className="text-[11px] font-bold">لم يتم رفع شعار بعد</p>
              </div>
            )}

            <label className="cursor-pointer inline-flex items-center justify-center gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-indigo-300 hover:text-indigo-600 text-slate-700 dark:text-slate-200 px-4 py-2 rounded-xl text-xs font-black shadow-2xs transition-all w-full sm:w-auto">
              {uploading === 'logo' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4 text-indigo-600" />}
              تغيير الشعار
              <input
                type="file"
                className="hidden"
                accept="image/*"
                onChange={(e) => handleFileUpload(e, 'logo')}
                disabled={uploading === 'logo'}
              />
            </label>
          </div>
        </div>
      </div>
    </div>
  );
}
